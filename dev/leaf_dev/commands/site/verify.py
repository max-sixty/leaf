"""Verify that leaf.page serves one exact, coherent release in a real browser.

    uv run leaf-dev site verify [TARGET] [--release RELEASE] [--wait SECONDS]

The release pass loads three pages, holds each to the release `leaf-dev site build` built
(or `--release`), and prints their startup profile. `website-worker` runs it against
the built site through the local Worker and its page container, printing the Worker's
log beside a failure. That local pass also restores a private document, comment and
choice while its page container is stopped, then wakes the container for a mechanical
write after removing its saved source and log to prove external-record recovery.
`.github/workflows/publish-site.yaml` runs the local pass before deploying and the
release pass again against the deployed release.

A deployment reaches Cloudflare's edge within moments, and each session object runs
the deployed image from its first request after the deploy on. A pass starts sessions
of its own, so it verifies once the edge serves the release.
`--wait` owns that wait for every deploy: it reruns the whole pass until one verifies
or its seconds run out, and the last failure is the report.
"""

from __future__ import annotations

import base64
import json
import time
from collections.abc import Callable
from urllib.parse import urljoin, urlsplit

import click
from playwright.sync_api import Error as PlaywrightError

from leaf.source.render_probes import open_render_context, open_render_page
from leaf_dev.browser import go_to_threads, headless_shell, panel_view
from leaf_dev.startup import startup_line, startup_profile, startup_reading
from leaf_dev.website import (
    SITE,
    SITE_MANIFEST,
    AgentSession,
    LocalWorker,
    activation_read,
    activation_url,
    answered,
    check,
    load_presented,
    local_worker,
    read_state,
    said,
    user_session,
    wait_for_host_network,
)

PAGES = (
    ("/", True),
    ("/examples/triage-board/", True),
    ("/examples/feature-gallery/versions/v1.html", False),
)


def verify_page(
    browser,
    path: str,
    release: str,
    activate: bool,
    *,
    origin: str,
    settle_after_activation: Callable[[], None] | None = None,
) -> dict:
    context = open_render_context(browser)
    page = open_render_page(context)
    url = urljoin(f"{origin}/", path.lstrip("/"))
    failures, _ = load_presented(page, url)

    served = page.evaluate("window.__leafVerifier.release")
    check(served == release, f"{url} served release {served}")
    prefix = f"/_leaf-release/{release}/"
    resources = page.evaluate("window.__leafStartup.resourceNames")
    code = [
        resource
        for resource in resources
        if urlsplit(resource).path.endswith((".js", ".css", "registry.json"))
        and urlsplit(resource).netloc == urlsplit(origin).netloc
    ]
    check(code, f"{url} loaded no runtime resources")
    check(
        all(urlsplit(resource).path.startswith(prefix) for resource in code),
        f"{url} loaded unversioned runtime resources: {code}",
    )
    check(
        not any(
            urlsplit(resource).path.endswith("/api/news") for resource in resources
        ),
        f"{url} followed its news before interaction",
    )
    secure = urlsplit(origin).scheme == "https"
    identity_cookie = "__Host-leaf-page" if secure else "leaf-page-local"
    cookie_names = {cookie["name"] for cookie in context.cookies()}
    check(
        identity_cookie in cookie_names, f"{url} did not establish one session identity"
    )
    check(
        not any(
            name.startswith(
                (
                    "__Host-leaf-active-",
                    "leaf-active-local-",
                )
            )
            for name in cookie_names
        ),
        f"{url} activated a container before interaction",
    )
    media = page.evaluate("window.__leafVerifier.scopedMedia")
    expected_media = f"{media['root']}/media/0123456789abcdef.png"
    check(
        media["path"] == expected_media,
        f"{url} scoped private media into the release namespace: {media['path']}",
    )
    check(not failures, f"{url} reported browser errors: {said(failures)}")
    startup = startup_reading(page)
    if not activate:
        context.close()
        return startup

    state_url = urljoin(url, "api/state")
    passive_response = read_state(context.request, state_url)
    check(
        passive_response.headers.get("leaf-session") == "passive",
        f"{state_url} left the edge before interaction",
    )
    activation = activation_url(url, passive_response.json())
    # No wait here: `--wait` reruns the whole pass until the release verifies.
    activation_response = activation_read(context, activation)
    check(
        activation_response.headers.get("leaf-session") == "active",
        f"{activation} did not activate a private container",
    )
    check(
        isinstance(activation_response.json().get("document"), dict),
        f"{activation} returned no document",
    )
    if settle_after_activation is not None:
        settle_after_activation()
    state_response = read_state(
        context.request,
        state_url,
        headers={"Leaf-Release": release},
    )
    check(
        state_response.headers.get("leaf-session") == "active",
        f"{state_url} did not reach a private container",
    )
    state = state_response.json()
    check(
        state.get("release") == release,
        f"{state_url} reached a container on another release",
    )
    if path == "/examples/triage-board/":
        neighbor_url = urljoin(f"{origin}/", "how-it-works/")
        neighbor = open_render_page(context)
        neighbor_failures, neighbor_response = load_presented(
            neighbor,
            neighbor_url,
            f"{neighbor_url} did not load beside an active page",
        )
        check(
            neighbor_response.headers.get("leaf-session") != "active",
            f"{neighbor_url} inherited another page's private container",
        )
        check(
            not neighbor_failures,
            f"{neighbor_url} reported browser errors: {said(neighbor_failures)}",
        )
        neighbor.close()
    context.close()
    return startup


def verify_cross_tab_activation(
    browser, *, origin: str, settle_after_activation: Callable[[], None] | None = None
) -> None:
    """One interacting tab must wake another tab sharing its browser session."""
    context = open_render_context(browser)
    if settle_after_activation is not None:
        # Allocate this identity's local container before Chrome's interaction.
        # Docker changes host interfaces; the page under test must remain passive.
        neighbor = f"{origin}/"
        state_url = urljoin(neighbor, "api/state")
        state = read_state(context.request, state_url).json()
        activation_read(context, activation_url(neighbor, state))
        settle_after_activation()
    url = f"{origin}/examples/triage-board/"
    state_url = urljoin(url, "api/state")
    leader = open_render_page(context)
    follower = open_render_page(context)
    for page in (leader, follower):
        load_presented(page, url)
    passive = read_state(context.request, state_url)
    check(
        passive.headers.get("leaf-session") == "passive",
        f"{state_url} activated before the cross-tab interaction",
    )
    follower.evaluate("window.__leafVerifier.observeCrossTabActivation")
    # Admit the response that really allocated this session, not a synthetic active
    # header whose background news request could allocate after this fixture closes.
    activation = activation_url(url, passive.json())
    with leader.expect_response(
        lambda response: response.url == activation
    ) as response:
        leader.evaluate(
            """(url) => {
                window.__leafVerifier.activateSession(url).catch(console.error);
            }""",
            activation,
        )
    activated = answered(response.value, activation).json()
    check(
        isinstance(activated.get("document"), dict),
        "activation returned no document",
    )
    follower.wait_for_function("window.__leafVerifier.crossTabActivated")
    context.close()


def shown_ids(state: dict) -> set[str]:
    """The ids of the logged events `state` shows: the events a tab reads, and the
    comment that opens each thread of its views, whose id is the thread's."""
    views = (state["browser"] or {"views": {}})["views"].values()
    return {event["id"] for event in state["events"]} | {
        thread["id"] for view in views for thread in view["thread"]["threads"]
    }


def verify_saved_state(browser, worker: LocalWorker) -> dict[str, dict]:
    """A cold browser restores a private page while its page container is stopped.

    The fixture writes from inside this run's container, which needs no model turn. The
    browser then gets a revised document, its captured stylesheet, a saved comment and
    choice from durable delivery. A mechanical media write wakes the container and
    proves the canonical record is restored for writes.
    Elapsed time is a profile, while an unchanged running-container set is the gate.
    """
    url = f"{worker.origin}/examples/heat-loss/"
    state_url = urljoin(url, "api/state")
    before = worker.containers()
    session = user_session(browser, url, state_url, worker.release)
    if not isinstance(session, AgentSession):
        raise RuntimeError(f"saved-state fixture could not activate: {session}")
    cookies = session.context.cookies()
    session.context.close()
    wait_for_host_network()
    allocated = worker.containers() - before
    check(len(allocated) == 1, f"fixture allocated {len(allocated)} page containers")
    container = allocated.pop()
    seeded = worker.python(container, saved_state_fixture())
    # Read through the real HTTP owner too; it must agree with the fixture's commits.
    context = open_render_context(browser)
    context.add_cookies(cookies)
    current = read_state(context.request, state_url).json()
    check(
        current["active"]["revision"] == seeded["revision"],
        "private revision was not activated",
    )
    warm_page = open_render_page(context)
    warm_failures, _ = load_presented(
        warm_page, url, "warm private document did not load"
    )
    check(not warm_failures, f"warm saved-state browser errors: {warm_failures}")
    warm_profile = startup_reading(warm_page)
    context.close()
    # Docker may retain a stopped container's writable layer. Empty the fixture's
    # saved source and log there so the next write must restore the external
    # record, just as a replacement container must. Published baseline assets stay
    # intact. The container stops first, since its server would publish the emptied
    # files as the session's own change.
    page_path = worker.python(
        container, SAVED_STATE_PAGE + "print(json.dumps(str(page)))\n"
    )
    worker.stop(container)
    worker.empty(container, [f"{page_path}/index.html", f"{page_path}/events.jsonl"])
    asleep = worker.containers()
    context = open_render_context(browser)
    context.add_cookies(cookies)
    page = open_render_page(context)
    failures, response = load_presented(
        page, url, "saved private document did not load"
    )
    check(
        response.headers.get("leaf-state-source") == "durable",
        "private document woke its container",
    )
    page.locator("#saved-state-recall").wait_for(state="visible")
    page.locator("#heat-opt-window[selected]").wait_for(state="visible")
    state_response = read_state(context.request, state_url)
    check(
        state_response.headers.get("leaf-state-source") == "durable",
        "saved state woke its container",
    )
    state = state_response.json()
    check(
        {seeded["comment"], seeded["choice"]} <= shown_ids(state),
        "saved events were not restored",
    )
    resource_url = page.locator('link[href*="saved-state-recall.css"]').get_attribute(
        "href"
    )
    check(
        resource_url is not None and "/revisions/" in resource_url,
        "private stylesheet was not revision scoped",
    )
    resource = answered(context.request.get(urljoin(url, resource_url)), resource_url)
    check(
        resource.headers.get("leaf-state-source") == "durable",
        "private revision resource woke its container",
    )
    check(
        resource.text() == seeded["stylesheet"], "private revision stylesheet changed"
    )
    revision_url = urljoin(url, f"revisions/{seeded['revision_name']}")
    revision = answered(context.request.get(revision_url), revision_url)
    check(
        revision.headers.get("leaf-state-source") == "durable",
        "private revision document woke its container",
    )
    check(
        "Saved private document" in revision.text(),
        "private revision document was lost",
    )
    check(
        worker.containers() == asleep, "reading saved content started a page container"
    )
    profile = startup_reading(page)
    # Media ingestion uses the same canonical write transaction but dispatches no
    # agent. It proves that reads did not replace the record the next writer uses.
    uploaded = answered(
        context.request.post(
            urljoin(url, "api/media"),
            data=base64.b64decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGbcAAAAASUVORK5CYII="
            ),
            headers={
                "Content-Type": "image/png",
                "Leaf-Release": worker.release,
            },
        ),
        urljoin(url, "api/media"),
    )
    check(uploaded.json().get("path"), "the next write did not upload media")
    wait_for_host_network()
    resumed = read_state(context.request, state_url).json()
    check(
        {seeded["comment"], seeded["choice"]} <= shown_ids(resumed),
        "the next write lost saved events",
    )
    check(
        resumed["active"]["revision"] == seeded["revision"],
        "the next write lost the private document",
    )
    check(worker.containers() != asleep, "the mutation did not wake the container")
    # The last good revision outlives a source that fails its check, so the active
    # revision alone can't show the source was restored.
    [woken] = worker.containers() - asleep
    check(
        worker.python(
            woken,
            SAVED_STATE_PAGE
            + "print(json.dumps('saved-state-recall' in (page / 'index.html').read_text()))\n",
        ),
        "the next write lost the private source",
    )
    # Opening the thread focuses its reply box, and a text box's focus starts the
    # session's container (`prewarmContainer`), so it comes after the reads and
    # the write above, which must each find the container stopped.
    go_to_threads(page)
    page.locator(
        ".lf-fp-thread", has_text="Saved before the container stopped."
    ).click()
    page.locator(panel_view("thread")).get_by_text(
        "Saved before the container stopped.", exact=True
    ).wait_for(state="visible")
    check(not failures, f"saved-state browser errors: {failures}")
    context.close()
    return {"running": warm_profile, "stopped": profile}


# Runs only in a verifier-owned container. It writes files as the agent does, and posts to
# the container's own server, whose private routes the Worker also uses: an event posted
# there starts no turn, and `fail` settles it, so the page owes no answer when it stops.
# Settling a choice writes the site's own words beside it, in a new revision.
SAVED_STATE_PAGE = f"""
import json, os
from pathlib import Path
root = Path(os.environ["LEAF_SITE_ROOT"])
manifest = json.loads((root / {SITE_MANIFEST!r}).read_text())
page = root / manifest["pages"]["/examples/heat-loss"]["directory"]
"""


def saved_state_fixture(origin: str = "http://127.0.0.1:8080") -> str:
    """The script that gives the page at `origin`, inside its container, a revised
    document, a stylesheet, a comment and a choice."""
    return (
        SAVED_STATE_PAGE
        + f"""
import urllib.request
url = "{origin}/examples/heat-loss/"
"""
        + r"""
def ask(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request) as response:
        return json.load(response)
def write(name, **event):
    event = {"attempt": f"saved-state-{name}", "revision": active["revision"], **event}
    answer = ask("api/event", event)
    ask("_leaf/agent/fail", {"event": answer["event"]["id"], "failure": "startup_failed"})
    return answer["event"]["id"]
before = ask("api/state")["active"]["revision"]
stylesheet = "#saved-state-recall { font-weight: 600; }\n"
(page / "page").mkdir(exist_ok=True)
(page / "page/saved-state-recall.css").write_text(stylesheet)
source = (page / "index.html").read_text()
source = source.replace("</head>", '<link rel="stylesheet" href="/page/saved-state-recall.css"></head>')
source = source.replace("</main>", '<p id="saved-state-recall">Saved private document</p></main>')
(page / "index.html").write_text(source)
state = ask("api/state")
active = state["active"]
if active["revision"] == before:
    raise RuntimeError(f"the revised document did not activate: {state.get('source_error')}")
choice = write("choice", kind="action", widget="heat-first", verb="choose", detail={"value": ["heat-opt-window"]}, answered=True)
comment = write("comment", kind="comment", text="Saved before the container stopped.")
active = ask("api/state")["active"]
print(json.dumps({"revision": active["revision"], "revision_name": Path(active["url"]).name, "comment": comment, "choice": choice, "stylesheet": stylesheet}))
"""
    )


def built_release() -> str:
    """The release `leaf-dev site build` last built."""
    return json.loads((SITE / SITE_MANIFEST).read_text(encoding="utf-8"))["release"]


@click.command("verify")
@click.argument("target", default="https://leaf.page")
@click.option(
    "--release",
    help="Require this release (default: the one `leaf-dev site build` built).",
)
@click.option(
    "--wait",
    type=int,
    default=0,
    metavar="SECONDS",
    help="Rerun a failed pass until one verifies or SECONDS pass.",
)
def verify_site(target: str, release: str | None, wait: int) -> None:
    """Verify a release at TARGET: an origin, or `website-worker` for the built site
    through the local Worker. `leaf-dev journey run` runs the agent at either."""
    deadline = time.monotonic() + wait
    while True:
        try:
            verify_target(target, release)
            return
        except (RuntimeError, PlaywrightError) as error:
            if time.monotonic() >= deadline:
                raise
            print(f"Not verified yet, retrying: {error}", flush=True)
            time.sleep(10)


def verify_target(target: str, release: str | None) -> None:
    """One release pass at TARGET."""
    if target == "website-worker":
        with local_worker() as worker:
            run_verification(
                worker.origin,
                release or worker.release,
                settle_after_activation=wait_for_host_network,
                worker=worker,
            )
        return
    run_verification(target.rstrip("/"), release or built_release())


def run_verification(
    origin: str,
    release: str,
    *,
    settle_after_activation: Callable[[], None] | None = None,
    worker: LocalWorker | None = None,
) -> None:
    """Run the release pass against `origin`, including stopped-container reads locally."""
    profiles = {}
    with headless_shell() as browser:
        print("Leaf startup profile (observed, not a pass/fail budget):", flush=True)
        for path, activate in PAGES:
            profile = verify_page(
                browser,
                path,
                release,
                activate,
                origin=origin,
                settle_after_activation=settle_after_activation,
            )
            profiles[path] = startup_profile(profile)
            print(startup_line(path, profile), flush=True)
        verify_cross_tab_activation(
            browser, origin=origin, settle_after_activation=settle_after_activation
        )
        if worker is not None:
            recalled = verify_saved_state(browser, worker)
            for phase, profile in recalled.items():
                profiles[f"saved-state-{phase}"] = startup_profile(profile)
                print(
                    startup_line(f"saved state, container {phase}", profile), flush=True
                )
    if worker is not None:
        output = worker.evidence / "startup.json"
        output.write_text(
            json.dumps({"release": release, "profiles": profiles}, indent=2) + "\n"
        )
        print(f"Startup evidence: {output}", flush=True)
    print(f"✓ {origin} serves release {release}")


if __name__ == "__main__":
    verify_site(prog_name="leaf-dev site verify")
