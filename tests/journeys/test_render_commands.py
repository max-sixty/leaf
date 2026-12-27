"""Render, shot, and browser-gate command tests."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import urllib.request
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import pytest
from conftest import LEAF_COMMAND
from faulting_proxy import faulting_proxy
from interact_support import (
    WIDGET_FIXTURES,
    append_carried_log_record,
    install_payload,
)
from leaf_support import page_key, page_state, read_events, run_leaf, state_home
from model_folds import CELLS
from PIL import Image, ImageStat
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import (
    SHOT_PAGE,
    SHOT_SRC,
    SHOTS,
    UNMARKABLE_PAGE,
    UNPARSABLE_DIAGRAM,
    shown_frames,
    solid_png,
)
from render_harness import (
    LONG_PAGE,
    TOKEN,
    evaluate_probe,
    example_media,
    leaf_page,
    open_page,
    render_revision,
    rendered,
    reported_browser_errors,
    run_page_code,
    stamp_page,
    told,
    wait_until_ready,
)

from leaf_dev.example_data import named_source
from leaf_dev.page_css import KEPT_IN_VIEW

pytestmark = pytest.mark.shifts_unsurveyed

# The variables that name a host's browser, and the one that pins the window a check
# reads at.
BROWSER_VARIABLES = ("LEAF_BROWSER_EXECUTABLE", "CHROME_PATH", "CHROME_BIN")
PIN_VARIABLE = "LEAF_RENDER_VIEWPORT"


def unnamed_browser():
    """This process's environment with every browser variable cleared, for a child
    whose subject is the launch a host that named none gets.

    Unnaming means clearing all of them, not leaf's alone: Leaf reads three, and empty is none in each. The GitHub runner image really does export
    CHROME_BIN, so a test that cleared one and inherited the rest would run the named
    arm twice and never reach the channel it meant to check."""
    return os.environ | dict.fromkeys(BROWSER_VARIABLES, "")


def no_browser(report: dict) -> str:
    """Why no browser read the page, as the check's one `no-browser` finding says."""
    [why] = [
        f["values"]["error"] for f in report["findings"] if f["code"] == "no-browser"
    ]
    return why


def show_in(url, width, height, color_scheme="light"):
    """Report a window as the browser the page at `url` was last read in."""
    snapshot = {
        "viewport": {"width": width, "height": height},
        "color_scheme": color_scheme,
        "user_agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"
        " AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
    }
    request = urllib.request.Request(
        urljoin(url, f"/api/reader?t={TOKEN}"),
        json.dumps(snapshot).encode(),
        {"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request) as answer:
        assert answer.status == 204


def restate(page_dir, page, source, attributes, *, wait=True):
    """Restate a live shot's attributes via a revision, replacing the old element attrs."""
    updated = source
    for name, value in attributes.items():
        if value is None:
            updated = re.sub(rf'\s+{re.escape(name)}="[^"]*"', "", updated, count=1)
        elif re.search(rf'\b{re.escape(name)}="[^"]*"', updated):
            updated = re.sub(
                rf'\b{re.escape(name)}="[^"]*"', f'{name}="{value}"', updated, count=1
            )
        else:
            updated = updated.replace("<lf-shot ", f'<lf-shot {name}="{value}" ', 1)
    stamp_page(page_dir, updated, "restate shot")
    if wait:
        told(page)
    return updated


TOUCH_ONLY = {
    "description": "A widget whose module throws on a device with touch input.",
    "attributes": {
        "type": "object",
        "properties": {},
        "required": ["id"],
        "additionalProperties": False,
    },
    "content": "empty",
    "example": '<lf-touch-only id="example"></lf-touch-only>',
}
FILM_DECLARATION = {
    tag: {
        "description": f"A <{tag}> page widget.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
    }
    for tag in ("lf-film", "lf-loader")
}
FILM_PAGE = LONG_PAGE.replace(
    "</main>", '<lf-film id="film"></lf-film><lf-loader id="loader"></lf-loader></main>'
)
REACH_CASES = """<script>
          const control = document.getElementById('c-bearer');
          const link = document.createElement('a');
          link.id = 'native-link';
          link.className = 'lf-ui';
          link.href = '#h';
          link.textContent = 'Read context';
          const hidden = document.createElement('span');
          hidden.id = 'hidden-note';
          hidden.className = 'lf-ui';
          hidden.hidden = true;
          hidden.textContent = 'opens in a new tab';
          control.prepend(link, hidden);

          const option = document.getElementById('c-lax');
          const shown = document.createElement('span');
          shown.id = 'shown-note';
          shown.className = 'lf-ui';
          shown.textContent = 'opens in a new tab';
          const row = document.createElement('div');
          row.id = 'unreachable-row';
          row.className = 'lf-ui';
          row.innerHTML = '<strong>Session cookies</strong>';
          const button = document.createElement('button');
          button.id = 'unreachable-button';
          button.setAttribute('data-lf-said', '');
          button.textContent = 'Lax, host-only';
          option.prepend(shown, row, button);

          // A visible control and an otherwise identical one below an
          // unscrollable clip keep the control-reachability field non-vacuous.
          const holder = document.createElement('div');
          holder.id = 'clipped-holder';
          holder.className = 'lf-ui';
          holder.style.cssText = 'position:fixed;left:0;top:100px;width:120px;'
            + 'height:40px;overflow:hidden';
          for (const [id, words] of [['shown-offer', 'Reachable'], ['clipped-offer', 'Clipped']]) {
            const offer = document.createElement('button');
            offer.id = id;
            offer.className = 'lf-reach-control lf-ui';
            offer.setAttribute('data-lf-offer', '');
            offer.textContent = words;
            offer.style.cssText = 'display:block;height:20px;margin:0';
            if (id === 'clipped-offer') offer.style.marginTop = '40px';
            holder.append(offer);
          }
          document.body.append(holder);
</script>"""

# A page's own `lf-film`, which paints with the `film.js` each test writes into the page.
FILM_WIDGET = (WIDGET_FIXTURES / "painted-film.js").read_text()
# A page's own `lf-loader` whose load succeeds, the page code a check passes, and one
# whose load rejects, which a check names by the line that threw.
CLEAN_LOADER = (WIDGET_FIXTURES / "clean-loader.js").read_text()
REJECTING_LOADER = (WIDGET_FIXTURES / "rejecting-loader.js").read_text()
REJECTED_AT = next(
    at
    for at, line in enumerate(REJECTING_LOADER.splitlines(), 1)
    if line.lstrip().startswith("throw ")
)


def test_check_render_refuses_what_only_a_browser_can_see(serve):
    """`page check --render` end to end, as the agent runs it: the static lint
    passes both sources, and only one renders clean. The broken source is deliberately
    unstamped — refusing it before `page stamp` names it is the gate's whole job,
    so the preview server has to expose the exact candidate without activating it.

    The clean source goes through the installed Chrome the default channel finds; the
    executable leaf's browser variable names is
    `test_an_installed_payload_passes_its_real_browser_gate`'s. This arm states every
    variable empty rather than inheriting whatever the developer or the job
    exported, since a set one would otherwise turn the channel this arm exists to
    cover into a run of the named one. A runner image really does export
    CHROME_BIN, so unnaming leaf's alone is not unnaming. A clean result has to name
    the browser that drew the page: a clean gate telling a Chromium host that Chrome
    drew it is the same false claim on the way out that the failure messages stopped
    making. Findings leave the author pictures of the page that needs fixing."""
    serve(LONG_PAGE)
    d = serve.page_dir

    def gate(*flags):
        return subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d), "--render", *flags],
            capture_output=True,
            text=True,
            check=False,  # both exit codes are the subject
            env=unnamed_browser(),
        )

    ok = gate()
    assert ok.returncode == 0, ok.stdout + ok.stderr
    clean = json.loads(ok.stdout)
    assert clean["browser"]["browser"] == "Chrome"

    # Words standing in no box of their own pass the static lint, and only a layout
    # engine sees that no comment or mark has anywhere to land on them.
    (d / "index.html").write_text(UNMARKABLE_PAGE)
    broken = gate()
    assert broken.returncode == 1, broken.stderr
    report = json.loads(broken.stdout)
    assert report["status"] == 1
    gates = ["page code", "render check"]
    assert report["browser"]["asked"] == report["browser"]["ran"] == gates
    assert report["browser"]["browser"] == "Chrome"
    [ghost] = [f for f in report["findings"] if f["code"] == "unmarkable"]
    assert ghost["at"] == "<div id=ghost>" and ghost["severity"] == "error", report
    screens = report["browser"]["screens"]
    into = Path(screens["directory"])
    names = {name for view in screens["views"] for name in view["files"]}
    assert {"desktop-1280px-1.png", "widest-1920px.png", "phone-390px-1.png"} <= names
    assert "widest-1920px-2.png" not in names
    assert all((into / name).is_file() for name in names)


def test_a_passing_render_check_saves_the_screens_the_author_reads(
    serve, headless_shell
):
    """A clean `page check --render` saves screens and names them: the page top to
    bottom at the desktop viewport and on a phone, and one screen at each width where
    the page's own arrangement is at its tightest before it changes. A page keeping an
    aside beside a body that holds four tiles, under a header across both, changes
    twice there: its tiles wrap before its grid stacks.
    Each open question, a suggestion as much as a choice, gets the window `q` brings it
    into, as the user working the page meets it, including those `q` reaches past a
    page widget move handed back to the user, which is a stop of its own and no question."""
    tiles = "".join(
        f"<dl id='m{i}'><dt>metric {i}</dt><dd>{i}</dd></dl>" for i in range(4)
    )
    serve(
        leaf_page(
            "a page with an aside",
            "<header><h1>Rollout</h1></header>"
            "<div id='body'><lf-group id='ship-ask' label='Ship now?'><h2 id='ship-ask-h'>Ship now?</h2>"
            "<lf-options id='ship'><lf-option id='ship-now'>Now</lf-option>"
            "<lf-option id='ship-later'>Later</lf-option></lf-options></lf-group>"
            f"<div class='cells' id='2026-numbers'>{tiles}</div>"
            + "".join(
                f"<p id='para-{i}'>{'Body paragraph. ' * 30}</p>" for i in range(60)
            )
            + "".join(
                f"<lf-group id='ask-{i}' label='Ship part {i}?'><h2 id='ask-{i}-h'>Ship part {i}?</h2>"
                f"<lf-options id='o-{i}'><lf-option id='o-{i}-y'>Yes</lf-option>"
                f"<lf-option id='o-{i}-n'>No</lf-option></lf-options></lf-group>"
                for i in range(2)
            )
            + "<p id='note'>Keep this line.<lf-suggestion id='sug'><lf-old>"
            "Drop this one.</lf-old></lf-suggestion></p>"
            + "</div><aside id='checks'><p>Checks beside the body.</p></aside>",
            head=KEPT_IN_VIEW + CELLS,
            layout=None,
        )
    )
    # The first question is answered, and the host gave up on picking the answer up, which
    # hands the move back: the walk's first stop is that widget, ahead of every question.
    moved = serve.post_event(
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "ship",
            "verb": "choose",
            "detail": {"value": ["ship-now"]},
            "answered": True,
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "pickup",
            "author": "page",
            "attention": False,
            "events": [moved["id"]],
            "phase": "failed",
            "failure": "turn_failed",
            "session": "screens",
            "turn": "turn-1",
        },
    )
    questions = page_state(serve.page_dir)["work_lists"]["questions"]
    assert {"kind": "widget", "id": "ship"} in [item["subject"] for item in questions]

    ran = subprocess.run(
        [*LEAF_COMMAND, "page", "check", str(serve.page_dir), "--render"],
        check=False,
        capture_output=True,
        text=True,
        env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
    )
    assert ran.returncode == 0, ran.stdout + ran.stderr
    screens = json.loads(ran.stdout)["browser"]["screens"]
    into = Path(screens["directory"])
    shows = {name: view["shows"] for view in screens["views"] for name in view["files"]}
    names = sorted(path.name for path in into.iterdir())
    assert set(shows) <= set(names)
    passes = {"desktop-1280px-1.png", "widest-1920px.png", "phone-390px-1.png"}
    assert passes <= set(names)
    assert "widest-1920px-2.png" not in names
    assert Image.open(into / "desktop-1280px-1.png").size == (1280, 720)
    assert Image.open(into / "widest-1920px.png").size == (1920, 1080)
    arrangements = [name for name in names if name.endswith("-arrangement.png")]
    assert arrangements and all(
        Image.open(into / name).size[1] == 720 for name in arrangements
    ), arrangements
    assert {
        "1280px-question-1.png",
        "1280px-question-2.png",
        "1280px-question-3.png",
    } <= set(names)
    assert "1280px-question-4.png" not in names
    assert any("each press of `q`" in label for label in shows.values())
    assert '"Pre-handover review"' in screens["next"]
    assert any("<main> 1+2 → 1+1+1" in label for label in shows.values())
    assert any("<div id=2026-numbers> 4 → " in label for label in shows.values())
    # A page longer than its first screens says so rather than passing for read whole.
    assert "phone-390px-9.png" not in names
    assert any("phone, the first 8 of the page's" in label for label in shows.values())


def test_a_render_check_reads_the_desktop_in_the_users_window(
    serve, headless_shell, monkeypatch
):
    """With a browser's report of its window on the page, `page check --render`
    reads the desktop, its screens included, at that window and says so, and draws
    them preferring the scheme that browser drew the page in, with one desktop screen
    preferring the other; pinned, as the suite and evals pin it, it reads the fixed
    laptop window preferring light. The page takes the `reading` theme, which draws
    in either scheme."""
    show_in(serve(LONG_PAGE), 1000, 640, "dark")
    d = serve.page_dir

    def desktop(**pin):
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d), "--render"],
            capture_output=True,
            text=True,
            check=True,
            env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell} | pin,
        )
        browser = json.loads(ran.stdout)["browser"]
        into = Path(browser["screens"]["directory"])
        shows = {
            name: view["shows"]
            for view in browser["screens"]["views"]
            for name in view["files"]
        }
        drawn = {
            name: "dark" if lightness(into / name) < 128 else "light" for name in shows
        }
        return browser["desktop"], shows, drawn

    monkeypatch.delenv(PIN_VARIABLE)
    read, shows, drawn = desktop()
    assert read == {"width": 1000, "height": 640, "from": "the user's window"}
    assert drawn == {
        **dict.fromkeys(shows, "dark"),
        "light-1000px.png": "light",
    }, drawn
    assert drawn["desktop-1000px-1.png"] == drawn["phone-390px-1.png"] == "dark"
    assert shows["light-1000px.png"] == (
        "desktop, preferring the light scheme; every other screen prefers dark"
    )
    read, shows, drawn = desktop(**{PIN_VARIABLE: "fixed"})
    assert (read["width"], read["height"]) == (1280, 720), read
    assert drawn == {**dict.fromkeys(shows, "light"), "dark-1280px.png": "dark"}
    assert not [name for name in shows if "-question-" in name], shows
    # A page whose root declares only one color-scheme omits the alternate-scheme shot.
    (d / "index.html").write_text(
        LONG_PAGE.replace(
            "</head>", "<style>:root { color-scheme: light; }</style></head>"
        )
    )
    _, single_shows, single_drawn = desktop(**{PIN_VARIABLE: "fixed"})
    assert "dark-1280px.png" not in single_shows, single_shows
    assert single_drawn["desktop-1280px-1.png"] == "light"


def lightness(screen: Path) -> float:
    """The mean lightness of a screen, from 0 for black to 255 for white."""
    return ImageStat.Stat(Image.open(screen).convert("L")).mean[0]


BOARD_WORKSPACE = leaf_page(
    "Board",
    """
<header><h1 id="t">Board</h1></header>
<div id="board">{tiles}</div>
<footer id="legend"><p>Rates over 15 minutes</p></footer>
""".format(tiles="".join(f'<p id="b{k}" class="tile">{k}</p>' for k in range(8))),
    head="<style>.tile { block-size: 12rem; margin: 0 0 1rem; }</style>",
    layout="workspace",
)


def test_a_desktop_at_the_widest_window_keeps_its_own_screens(
    serve, headless_shell, monkeypatch
):
    """A reader whose window is already the widest the check resizes to gets one set of
    screens at that width, labelled as their desktop, rather than a second pass that
    repeats them. The page is a workspace filling that window, whose body scrolls
    between its header and footer, and a screenshot draws no scrollbar, so the desktop
    screen's label says how much of the body lies below what it shows; on a phone the
    workspace flows and the screens go down the page instead."""
    show_in(serve(BOARD_WORKSPACE), 1920, 900)
    d = serve.page_dir
    monkeypatch.delenv(PIN_VARIABLE)
    ran = subprocess.run(
        [*LEAF_COMMAND, "page", "check", str(d), "--render"],
        capture_output=True,
        text=True,
        check=True,
        env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
    )
    browser = json.loads(ran.stdout)["browser"]
    assert browser["desktop"]["width"] == 1920, browser["desktop"]
    files = [name for view in browser["screens"]["views"] for name in view["files"]]
    assert len(files) == len(set(files)), files
    shows = {
        name: view["shows"]
        for view in browser["screens"]["views"]
        for name in view["files"]
    }
    assert re.fullmatch(
        r"desktop, the whole page; <div id=board> scrolls \d+px past what it shows",
        shows["desktop-1920px-1.png"],
    ), shows
    assert not [name for name in shows if name.startswith("widest-")], shows
    assert "scrolls" not in shows["phone-390px-1.png"], shows


def test_a_named_browser_that_is_not_one_names_the_variable(serve, tmp_path):
    """A browser variable is the whole of what a host says about its browser, so a
    value naming no browser has to come back as that variable and that value rather
    than as Chrome, which the host never asked for.

    Whichever variable the host set is the one the message names. Reporting a
    CHROME_PATH browser as LEAF_BROWSER_EXECUTABLE's would be a false statement about
    the host's own configuration, and it points the reader at a variable they never
    set — so the second half checks the other two by their own names."""
    serve(LONG_PAGE)
    d = serve.page_dir
    missing = tmp_path / "not-a-browser"
    named = unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": str(missing)}

    checked = subprocess.run(
        [*LEAF_COMMAND, "page", "check", str(d), "--render"],
        capture_output=True,
        text=True,
        check=False,
        env=named,
    )
    assert checked.returncode == 0, checked.stdout + checked.stderr
    unavailable = no_browser(json.loads(checked.stdout))
    assert unavailable.startswith("no browser launched: ")
    assert "LEAF_BROWSER_EXECUTABLE" in unavailable and str(missing) in unavailable
    assert "Chrome did not launch" not in unavailable

    for variable in ("CHROME_PATH", "CHROME_BIN"):
        answered = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d), "--render"],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser() | {variable: str(missing)},
        )
        assert answered.returncode == 0, answered.stdout + answered.stderr
        unavailable = no_browser(json.loads(answered.stdout))
        assert variable in unavailable and str(missing) in unavailable
        assert "LEAF_BROWSER_EXECUTABLE" not in unavailable


def test_an_installed_payload_passes_its_real_browser_gate(tmp_path, headless_shell):
    """Exercise the copied artifact a harness installs, never an import from this checkout.

    Its browser gate runs on a named Chromium, since the install is where a host with
    a Chromium and no Chrome meets it, and its result names that executable rather
    than Chrome; the default channel's Chrome is
    `test_check_render_refuses_what_only_a_browser_can_see`'s."""
    installed = install_payload(tmp_path / "host" / "leaf")
    launcher = installed / "bin" / "leaf"
    elsewhere = tmp_path / "unrelated-project"
    elsewhere.mkdir()
    page_dir = tmp_path / "state" / "page"

    init = subprocess.run(
        [
            launcher,
            "page",
            "init",
            "--package",
            "reading",
            "--package",
            "diagram",
            page_dir,
        ],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert init.returncode == 0, init.stderr
    reference = subprocess.run(
        [launcher, "page", "reference", page_dir],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert reference.returncode == 0, reference.stderr
    installed_registry = json.loads(reference.stdout)
    assert "lf-diagram" in installed_registry
    assert installed_registry["$layer"]["packages"] == ["reading", "diagram"]
    (page_dir / "index.html").write_text(named_source("release-notes").read_text())
    shutil.copytree(example_media(), page_dir / "media", dirs_exist_ok=True)
    stamp = subprocess.run(
        [
            launcher,
            "page",
            "stamp",
            page_dir,
            "--text",
            "installed-payload smoke",
        ],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert stamp.returncode == 0, stamp.stderr

    rendered = subprocess.run(
        [launcher, "page", "check", page_dir, "--render"],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
        env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
    )
    assert rendered.returncode == 0, rendered.stdout + rendered.stderr
    assert json.loads(rendered.stdout)["browser"]["browser"] == headless_shell


def test_the_shim_runs_the_gate_from_anywhere(serve, tmp_path, headless_shell):
    """`leaf` is what the skill hands an agent, so the shim's own resolution
    is load-bearing: it names the payload project from its own location rather
    than letting uv find whatever project the cwd sits in. Running it from an
    unrelated directory exercises that.

    The version under it carries a diagram body the renderer refuses — a shape the
    static lint cannot reach, since it validates the element and never the
    notation inside it. The widget fails soft and reports it, and a data body is
    what sends plain `page check` to the browser to hear that report, which is why
    the check is worth its couple of seconds."""
    serve(UNPARSABLE_DIAGRAM)
    d = serve.page_dir

    shim = Path(__file__).parents[2] / "bin" / "leaf"
    for executable in ("", headless_shell):
        run = subprocess.run(
            [str(shim), "page", "check", str(d)],
            cwd=tmp_path,
            capture_output=True,
            text=True,
            check=False,
            env=os.environ | {"LEAF_BROWSER_EXECUTABLE": executable},
        )
        assert run.returncode == 1, run.stdout + run.stderr
        # "needs Playwright" here would mean the shim dispatched the plain `uv run`.
        # The report names the widget, gives Pele's reason and locates its call site.
        report = json.loads(run.stdout)
        assert report["browser"]["ran"] == ["page code"]
        [error] = [f["text"] for f in report["findings"] if f["severity"] == "error"]
        assert '<lf-diagram id="d-broken"> failed:' in error
        assert "No diagram type detected" in error
        assert "/widgets/lf-diagram.js:" in error
        assert "leaf-unsupported" not in error
        assert "Ada,Review,3" not in error


def test_plain_check_runs_a_page_whose_widget_reads_media(serve, headless_shell):
    """A screenshot pair whose focus falls outside its captures is refused only by
    lf-shot's module, once it has decoded both images; the static check proves the files
    exist and never opens them. Plain `page check` runs the page, so the author hears the
    refusal before the user meets an error box where the pair should have been, and the
    same page passes once the focus is gone."""
    serve(
        SHOT_PAGE.replace('id="shot-nav"', 'id="shot-nav" focus="500 200 300 300"'),
        media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
    )
    d = serve.page_dir

    def check(status):
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d)],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
        )
        assert ran.returncode == status, ran.stdout + ran.stderr
        report = json.loads(ran.stdout)
        assert report["browser"]["ran"] == ["page code"], report
        return [f["text"] for f in report["findings"] if f["severity"] == "error"]

    [error] = check(1)
    refusal = (
        '<lf-shot id="shot-nav"> failed: focus 500,200 300×300 CSS px falls outside'
    )
    assert refusal in error

    (d / "index.html").write_text(SHOT_PAGE)
    assert check(0) == []


def test_plain_check_shows_the_author_the_page_and_names_every_fault_at_once(
    serve, headless_shell
):
    """The author looks at the page before serving it, so plain `page check` saves one
    picture of the reader's window as the page opens, whatever else it finds. Here the
    markup asks a question with no words, which refuses the source, and a chart's body
    throws: one check names both, and its picture shows the drawn page. The next check
    replaces the picture. Markup that leaves nothing to draw is reported alone."""
    asked = '<lf-options id="pick"><lf-option id="a">One</lf-option></lf-options>'
    broken = leaf_page(
        "Two faults",
        f'{asked}<lf-diagram id="flow"><pre>not a diagram</pre></lf-diagram>'
        '<p style="block-size: 3000px">Long.</p>',
    )
    serve(leaf_page("Clean", '<p id="words">Words.</p>'))
    d = serve.page_dir

    def check(html, status):
        (d / "index.html").write_text(html)
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d)],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser()
            | {"LEAF_BROWSER_EXECUTABLE": headless_shell, PIN_VARIABLE: "fixed"},
        )
        assert ran.returncode == status, ran.stdout + ran.stderr
        report = json.loads(ran.stdout)
        errors = [f["code"] for f in report["findings"] if f["severity"] == "error"]
        return report["browser"], errors

    browser, errors = check(broken, 1)
    assert errors == ["unnamed-question", "page-report"]
    desktop, phone = browser["screens"]["views"]
    assert desktop["shows"] == "desktop, the whole page"
    assert phone["shows"].startswith("phone, the whole page"), phone
    for view, size in ((desktop, (1280, 720)), (phone, (390, 720))):
        assert len(view["files"]) > 1, view
        with Image.open(
            Path(browser["screens"]["directory"]) / view["files"][0]
        ) as drawn:
            assert drawn.size == size
            darkest, lightest = drawn.convert("L").getextrema()
            assert darkest != lightest, "the picture is one flat color"

    browser, errors = check(leaf_page("Clean", '<p id="words">Words.</p>'), 0)
    shows = [view["shows"] for view in browser["screens"]["views"]]
    assert (errors, shows) == ([], ["desktop, the whole page", "phone, the whole page"])

    browser, errors = check("<title>No head</title><p>Words.</p>", 1)
    assert ("head-count" in errors, browser) == (True, None)


def test_plain_check_says_what_a_phone_cant_reach(serve, headless_shell):
    """An author who looks only at their own window learns from plain `page check` which
    box is wider than a phone, whether the page scrolls sideways to it or cuts it off.
    It's advice, since a page may be meant for a wide window."""

    def advice(width, cut=False):
        box = f'<p id="wide" style="inline-size: {width}px; text-align: end">Words.</p>'
        if cut:
            box = f'<div style="overflow: hidden">{box}</div>'
        (serve.page_dir / "index.html").write_text(leaf_page("Width", box))
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(serve.page_dir)],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser()
            | {"LEAF_BROWSER_EXECUTABLE": headless_shell, PIN_VARIABLE: "fixed"},
        )
        assert ran.returncode == 0, ran.stdout + ran.stderr
        return json.loads(ran.stdout)["findings"]

    serve(leaf_page("Width", "<p>Words.</p>"))
    [found] = advice(600)
    assert (found["code"], found["severity"]) == ("page-scrolls", "advice")
    assert found["widths"] == [390, 390]
    assert "id=wide" in found["text"]
    [found] = advice(600, cut=True)
    assert (found["code"], found["severity"]) == ("clipped-out", "advice")
    assert "id=wide" in found["text"]
    assert advice(300) == []


def test_plain_check_runs_a_page_whose_widget_reads_fields(serve, headless_shell):
    """Only the browser knows which values a slider's step allows, so a playground's
    module alone refuses a preset the slider can't hold. Native fields in a widget send
    the check to the browser, so the author hears the refusal, with the value the slider
    would take instead, before the user meets an error box where the playground should
    have been."""
    source = leaf_page(
        "Line height",
        """<lf-group id="leading-ask" label="How far apart should lines stand?">
<h1>How far apart should lines stand?</h1>
<lf-playground id="leading" controls="top">
  <form>
  <button id="open" commandfor="leading" command="--set" value="gap=1.8">Open</button>
<label id="gap">Line height
    <input type="range" name="gap" min="1.2" max="2" step="0.2" value="1.6"></label><button>Use these settings</button></form>
  <p id="sample">Two lines of the same paragraph.</p>
  <output name="summary">Use line height <output for="gap"></output>.</output>
</lf-playground></lf-group>""",
    )
    serve(source)
    d = serve.page_dir

    def check(status, text):
        (d / "index.html").write_text(text)
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d)],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
        )
        assert ran.returncode == status, ran.stdout + ran.stderr
        report = json.loads(ran.stdout)
        assert report["browser"]["ran"] == ["page code"], report
        return [f["text"] for f in report["findings"] if f["severity"] == "error"]

    assert check(0, source) == []
    [preset] = check(1, source.replace("gap=1.8", "gap=1.7"))
    assert (
        "preset Open sets gap to 1.7, which it can't hold; its min, max and step make "
        "that 1.8" in preset
    )
    # Words get no number in reply: a slider given them takes its middle value.
    [words] = check(1, source.replace("gap=1.8", "gap=wide"))
    assert "preset Open sets gap to wide, which it can't hold\n" in words
    # A tick box takes `true` or `false`, and not the `on` a browser would send for it.
    ticked = source.replace("<button>", '<input type="checkbox" name="wide"><button>')
    assert check(0, ticked.replace("gap=1.8", "wide=true")) == []
    [box] = check(1, ticked.replace("gap=1.8", "wide=on"))
    assert "preset Open sets wide to on, which it can't hold\n" in box
    # A slider with no `name` is no field, so what shows its value names none.
    nameless = (
        source[: source.index("  <button id=")]
        + source[source.index('<label id="gap">') :]
    )
    errors = check(1, nameless.replace(' name="gap"', ""))
    assert '<output for="gap"> names no field' in errors[0]


def test_plain_check_runs_the_code_a_page_authored(serve, tmp_path, headless_shell):
    """A quick page takes plain `page check` and nothing else, so that is the check
    that has to run the page's own code: a widget that throws on its first paint, or
    a load that rejects, is otherwise heard of only once the user's browser reports
    it to the watcher. The check fails on those reports, worded as the watcher gets
    them — the painter's throw names the module under `page/` that threw, not the
    widget that called it — and passes the same page once its modules run clean.

    A host with no browser at all, as leaf.page's container is, skips the run with a
    note rather than refusing the page, since the same errors reach the author as
    `error` events once a browser draws it."""
    serve(
        LONG_PAGE,
        page_files={
            "registry.json": json.dumps(FILM_DECLARATION),
            "film.js": "export const paint = (el, step) =>\n"
            "  (el.textContent = (step.cmp ?? []).map(String).join());\n",
            "widgets/lf-film.js": FILM_WIDGET,
            "widgets/lf-loader.js": REJECTING_LOADER,
        },
    )
    d = serve.page_dir

    def check(status, *flags, **env):
        ran = subprocess.run(
            [*LEAF_COMMAND, "page", "check", str(d), *flags],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser() | env,
        )
        assert ran.returncode == status, ran.stdout + ran.stderr
        return json.loads(ran.stdout)

    (d / "index.html").write_text(FILM_PAGE)
    broken = check(1, LEAF_BROWSER_EXECUTABLE=headless_shell)
    errors = [f["text"] for f in broken["findings"] if f["severity"] == "error"]
    # Both failing widgets report their own error: one synchronous in `paint`, one async.
    assert len({error.splitlines()[0] for error in errors}) == 2, broken
    errors = "\n".join(errors)
    assert "map is not a function" in errors
    assert "at paint (" in errors
    assert "/page/film.js:2:" in errors
    assert "Error: the trace never loaded" in errors
    assert f"/page/widgets/lf-loader.js:{REJECTED_AT}" in errors
    # The page got ready all the same, so the render check reads the rest of it and
    # says each of those errors no second time.
    rendered = check(1, "--render", LEAF_BROWSER_EXECUTABLE=headless_shell)
    failed = [f["code"] for f in broken["findings"] if f["severity"] == "error"]
    assert [f["code"] for f in rendered["findings"] if f["severity"] == "error"] == (
        failed
    ), rendered
    assert rendered["browser"]["ran"] == ["page code", "render check"]
    shown = {
        view["shows"].partition(",")[0]
        for view in rendered["browser"]["screens"]["views"]
    }
    assert {"desktop", "phone"} <= shown, rendered

    unrun = check(0, LEAF_BROWSER_EXECUTABLE=str(tmp_path / "not-a-browser"))
    assert (unrun["browser"]["asked"], unrun["browser"]["ran"]) == (["page code"], [])
    assert no_browser(unrun).startswith("no browser launched: ")

    (d / "page" / "film.js").write_text(
        "export const paint = (el, step) =>\n"
        "  (el.textContent = [step.cmp].flat().map(String).join());\n"
    )
    (d / "page" / "widgets" / "lf-loader.js").write_text(CLEAN_LOADER)
    clean = check(0, LEAF_BROWSER_EXECUTABLE=headless_shell)
    assert clean["browser"]["ran"] == ["page code"]
    assert clean["browser"]["browser"] == headless_shell


from browser.threads import open_panel_thread
from interact_support import (
    add_test_widget,
    wait_for,
)
from render_harness import (
    CARRIED_DECISION,
    EXAMPLE_PACKAGES,
    REPLY_HOST_PAGE,
    SAMPLE_MARKUP,
    SAMPLE_TEXT,
    consume_browser_errors,
)


@pytest.mark.shifts_unsurveyed
def test_render_reads_widget_chrome_where_it_stands(
    browser, serve, tmp_path, monkeypatch
):
    """The user's reading of a page, on one page.

    The words a widget puts out of reach. A user selected a draft's heading, tried to
    comment on it, and got nothing back — twice, months apart, on the same page. The
    heading was the page's word in a row its author had marked as the runtime's, and
    `.lf-ui` is a look rather than a permission, so the class alone can't be the answer:
    the declaration goes on the label (base/ui-marks.js), and an undeclared word under chrome is
    reported. It is about a word the user was shown, so the check asks that first: a
    word the browser reads out and the page never paints is hidden with [hidden], the
    silence available in every root, and the same word shown is still reported. A
    visible control and an otherwise identical one below an unscrollable clip keep the
    control-reachability reading non-vacuous.

    The chrome half, asked where the nesting turns over. A widget's chrome is a
    `.lf-ui` the widget put inside itself. A widget in a message is the other way up:
    the runtime's own layer is above it and the widget has none of its own, so every
    word it holds sits under a `.lf-ui` with nothing wrong. Asking whether the *words*
    stand in a widget cannot tell those apart and accuses the second; asking whose the
    `.lf-ui` is can. One reply carries three widgets: a question, an exhibit beside it,
    and a badge whose module injects unmarked words under the chrome face. The panel
    around all three says nothing; the badge's own chrome is read exactly as it would
    be on a page. Nothing here had ever been rendered until a fixture asked the gate
    rather than the panel."""
    monkeypatch.chdir(tmp_path)
    package = tmp_path / ".leaf"
    add_test_widget(package, "lf-badge", upgrade=True)
    (package / "widgets" / "lf-badge.js").write_text(
        (WIDGET_FIXTURES / "reviewer-badge.js").read_text()
    )
    source = REPLY_HOST_PAGE.replace(
        "</main>", CARRIED_DECISION + REACH_CASES + "</main>"
    )
    url = serve(
        source,
        packages=(*EXAMPLE_PACKAGES, "./.leaf"),
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-decision",
            "author": "user",
            "revision": 1,
            "text": "What would the alternative look like?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-decision",
            "revision": 1,
            "text": SAMPLE_TEXT
            + "\n\n"
            + SAMPLE_MARKUP
            + '<lf-badge id="rp-badge">Weighed.</lf-badge>',
        },
    )
    page = open_page(browser, url)
    assert (
        page.locator(
            "#native-link, #hidden-note, #shown-note, #unreachable-row, "
            "#unreachable-button"
        ).count()
        == 5
    )
    assert page.locator("#hidden-note").is_hidden()
    assert page.locator("#shown-offer, #clipped-offer").count() == 2
    assert page.locator("#shown-offer").is_visible()
    # A label inside a form control no marker can reach is the suite's question of
    # Leaf's own modules (`tests/e2e/journeys/render-check-fixtures.spec.ts`), not the gate's.
    assert [
        said
        for said in evaluate_probe(page, "wordsInFormControls")
        if said["at"] == "<lf-option id=c-lax>"
    ] == [
        {
            "code": "form-control-words",
            "at": "<lf-option id=c-lax>",
            "words": "Lax, host-only",
        }
    ]
    page.close()

    failures = render_revision(browser.unwatched, url).failures
    clipped = [f for f in failures if f.code == "clipped-control"]
    assert [(f.values["id"], f.widths) for f in clipped] == [
        ("clipped-offer", (360, 1920))
    ], failures
    assert all(f.values["by"] == "<div id=clipped-holder>" for f in clipped), clipped
    words = sorted(
        {(f.code, f.at, f.values["words"]) for f in failures if f not in clipped}
    )
    assert words == [
        ("chrome-words", "<lf-badge id=rp-badge>", "Sent by the reviewer"),
        ("chrome-words", "<lf-option id=c-lax>", "Session cookies"),
        ("chrome-words", "<lf-option id=c-lax>", "opens in a new tab"),
    ], failures


@pytest.mark.shifts_unsurveyed
def test_a_widget_that_fails_in_a_message_is_refused_where_a_browser_draws_it(
    browser, serve, tmp_path, headless_shell
):
    """Nothing draws a message's widgets before the user opens its thread, so a
    thread command runs markup holding a widget only a browser can judge once
    before it posts, and refuses it with the widget's own error, as plain `page check`
    refuses a page. A host with no browser posts it unrun; the body its module cannot
    draw then reports to the author when the user opens its thread, naming the widget,
    and the author answers with a corrected reply."""
    url = serve(LONG_PAGE)
    d = serve.page_dir

    def post(executable):
        return subprocess.run(
            [
                *LEAF_COMMAND,
                "thread",
                "create",
                str(d),
                "--title",
                "Chart check",
                "--text",
                'See this.\n\n<lf-chart id="t-bad">\n<pre>\n{ marks: [ }\n</pre></lf-chart>',
            ],
            capture_output=True,
            text=True,
            check=False,
            env=unnamed_browser() | {"LEAF_BROWSER_EXECUTABLE": executable},
        )

    refused = post(headless_shell)
    assert refused.returncode != 0, refused.stdout + refused.stderr
    refusal = json.loads(refused.stdout)["error"]
    assert refusal.startswith("the HTML in the comment doesn't draw:"), refusal
    assert '<lf-chart id="t-bad"> failed: ' in refusal
    assert not [e for e in read_events(d) if e["kind"] == "comment"]

    posted = post(str(tmp_path / "none"))
    assert posted.returncode == 0, posted.stdout + posted.stderr

    [root] = [e["id"] for e in read_events(d) if e["kind"] == "comment"]
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    # The engine's own words for the body's syntax error, which differ by engine.
    said = page.evaluate(
        "body => { try { Function(`return (${body})`); } catch (error) { return error.message; } }",
        "{ marks: [ }",
    )
    expect(view.locator("#t-bad .lf-error")).to_contain_text(said)
    report = '<lf-chart id="t-bad"> failed: '
    consume_browser_errors(page, report)
    reported = wait_for(
        lambda: [event["text"] for event in read_events(d) if event["kind"] == "error"],
        bool,
        failure="the page never reported the chart",
    )
    assert len(reported) == 1 and reported[0].startswith(report), reported


def test_a_shot_compares_its_frames_with_a_direct_divider(browser, serve):
    """The live pair is continuously comparable through its native divider.

    Image clicks, pointer drag and the complete keyboard pattern move one divider,
    while print keeps the two complete frames and their order. The gate's pass is
    `test_render_reads_widget_chrome_where_it_stands`'s."""
    url = serve(
        SHOT_PAGE,
        media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
    )

    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.goto(url)
    wait_until_ready(page)
    comparison = page.locator("lf-shot .lf-shotcomparison")
    handle = comparison.get_by_role("slider")
    handle_face = comparison.locator(".lf-shot-divider-handle")
    expect(handle_face).to_be_visible()
    rail = page.locator("lf-shot .lf-shot-toolbar")
    expect(rail).to_have_count(1)
    expect(rail.locator(".lf-shotcap")).to_have_text(["Before", "After"])
    before_bounds = rail.locator('[data-lf-state="before"]').bounding_box()
    after_bounds = rail.locator('[data-lf-state="after"]').bounding_box()
    assert before_bounds is not None and after_bounds is not None
    expect(comparison).to_have_attribute("data-lf-position", "50")
    glyph = comparison.locator(".lf-shot-handle")
    expect(glyph).to_have_count(1)
    # The handle's glyph is a grip: two upright rules beside a filled bar.
    assert glyph.evaluate(
        "node => [getComputedStyle(node).borderStyle, "
        "getComputedStyle(node).borderRadius]"
    ) == ["none solid", "0px"]
    expect(handle).to_have_accessible_name("Before and After — the navigation rail")
    expect(handle).to_have_attribute("aria-valuetext", "Before 50%, After 50%")
    # Labels keep source order across the viewport-wide header, while fitted images
    # can be narrower. Each image half must show that source.
    comparison.scroll_into_view_if_needed()
    visible_halves = page.evaluate(
        """() => {
          const box = document.querySelector('lf-shot .lf-shotcomparison')
            .getBoundingClientRect();
          return [...document.querySelectorAll('lf-shot .lf-shot-toolbar .lf-shotcap')].map((cap, index) => {
            const x = box.left + box.width * (index === 0 ? 0.25 : 0.75);
            const hit = document.elementFromPoint(x, box.top + box.height / 2);
            return [cap.dataset.lfState, hit?.closest('.lf-shotframe')?.dataset.lfState];
          });
        }"""
    )
    assert before_bounds["x"] < after_bounds["x"]
    assert visible_halves == [["before", "before"], ["after", "after"]]
    page.emulate_media(media="print")
    assert shown_frames(page) == ["before", "after"]
    printed_tops = [
        page.locator(f'lf-shot .lf-shotframe[data-lf-state="{state}"]').bounding_box()[
            "y"
        ]
        for state in ("before", "after")
    ]
    assert printed_tops[0] < printed_tops[1], "paper put the after frame on top"
    page.emulate_media(media="screen")
    expect(comparison).to_be_visible()
    page.mouse.move(0, 0)
    divider_face = comparison.evaluate(
        """async node => {
          const divider = node.querySelector('.lf-shot-divider-line');
          const handle = node.querySelector('.lf-shot-divider-handle');
          await Promise.all(handle.getAnimations().map(animation => animation.finished));
          return {
            divider: getComputedStyle(divider).backgroundColor,
            handle: getComputedStyle(handle).backgroundColor,
          };
        }"""
    )
    assert divider_face["divider"] != divider_face["handle"]

    comparison.scroll_into_view_if_needed()
    bounds = comparison.bounding_box()
    assert bounds is not None
    image_point = (bounds["x"] + bounds["width"] / 4, bounds["y"] + 80)
    page.mouse.click(*image_point)
    expect(comparison).to_have_attribute("data-lf-position", "100")
    expect(handle).to_have_attribute("aria-valuetext", "Before 100%, After 0%")
    page.mouse.click(*image_point)
    expect(comparison).to_have_attribute("data-lf-position", "0")
    page.keyboard.down("Shift")
    page.mouse.click(*image_point)
    page.keyboard.up("Shift")
    expect(comparison).to_have_attribute("data-lf-position", "0")
    handle.fill("50")
    handle_face.click()
    expect(handle).to_be_focused()
    expect(comparison).to_have_attribute("data-lf-position", "50")
    page.keyboard.press("ArrowRight")
    expect(comparison).to_have_attribute("data-lf-position", "51")
    page.keyboard.press("End")
    expect(comparison).to_have_attribute("data-lf-position", "100")

    handle.focus()
    expect(handle).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(comparison).to_have_attribute("data-lf-position", "99")
    expect(handle).to_have_attribute("aria-valuetext", "Before 99%, After 1%")
    page.keyboard.press("Shift+ArrowLeft")
    expect(comparison).to_have_attribute("data-lf-position", "89")
    page.keyboard.press("End")
    expect(comparison).to_have_attribute("data-lf-position", "100")
    page.keyboard.press("Home")
    expect(comparison).to_have_attribute("data-lf-position", "0")

    handle.fill("50")
    expect(comparison).to_have_attribute("data-lf-position", "50")
    bounds = comparison.bounding_box()
    handle_bounds = handle_face.bounding_box()
    assert bounds is not None and handle_bounds is not None
    at = (
        handle_bounds["x"] + handle_bounds["width"] / 2,
        handle_bounds["y"] + handle_bounds["height"] / 2,
    )
    page.mouse.move(*at)
    page.mouse.down()
    page.mouse.move(at[0] + bounds["width"] / 4, at[1], steps=4)
    page.mouse.up()
    dragged = float(comparison.get_attribute("data-lf-position"))
    assert 70 <= dragged <= 80
    expect(handle).to_have_attribute(
        "aria-valuetext", f"Before {dragged:g}%, After {100 - dragged:g}%"
    )

    handle.fill("100")
    expect(comparison).to_have_attribute("data-lf-position", "100")
    handle.focus()
    page.keyboard.press("End")
    expect(handle).to_be_focused()
    width = handle_face.evaluate(
        "node => getComputedStyle(node).outlineStyle === 'none' ? 0 :"
        " parseFloat(getComputedStyle(node).outlineWidth)"
    )
    assert width > 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_shot_keeps_inspection_across_replaced_captures_and_their_refusals(
    request, serve, engine
):
    """A live shot whose captures and facts a script replaces keeps the reader's
    inspection: the focused control, the view, the divider and 100%. A focus outside
    its captures is refused in the shot with the control's focus kept, and correcting it shows the new pair at its new size, in Firefox too, whose decode
    of a reused image can be stale. In Pixels a replaced pair's frames show as they
    load, with no mask until their own is encoded, and a refused pair draws no frames
    beside its refusal."""
    browser = request.getfixturevalue(engine)
    large = [
        solid_png(1200, 1000, colour) for colour in ((220, 230, 240), (240, 230, 220))
    ]
    large_src = [
        f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png" for data in large
    ]
    source = leaf_page(
        "Replaced captures",
        f'<h1>Replaced captures</h1><lf-shot id="replaced" alt="a pair" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>',
    )
    media = {SHOT_SRC[n]: data for n, data in SHOTS.items()}
    page = open_page(
        browser,
        live_url(serve(source, media=media | dict(zip(large_src, large, strict=True)))),
    )
    shot = page.locator("#replaced")
    slider = shot.get_by_role("radio", name="Slider", exact=True)
    slider.click()
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("button", name="100%", exact=True).click()
    divider = shot.get_by_role("slider")
    divider.press("Home")
    divider.press("ArrowRight")
    slider.focus()
    expect(slider).to_be_focused()
    focused = slider.element_handle()
    first_frame = shot.locator(".lf-shotframe").first.element_handle()
    first_image = shot.locator(".lf-shotframe img").first.element_handle()
    actual = shot.get_by_role("button", name="100%", exact=True, include_hidden=True)

    source = restate(
        serve.page_dir,
        page,
        source,
        {"before": SHOT_SRC["after"], "after": SHOT_SRC["before"]},
    )
    expect(shot.locator('.lf-shotframe[data-lf-state="before"] img')).to_have_attribute(
        "src", re.compile(re.escape(SHOT_SRC["after"]) + "$")
    )
    expect(slider).to_be_focused()
    assert slider.evaluate("(node, focused) => node === focused", focused)
    expect(slider).to_have_attribute("aria-checked", "true")
    expect(shot.locator(".lf-shotcomparison")).to_have_attribute(
        "data-lf-position", "1"
    )
    expect(actual).to_have_attribute("aria-pressed", "true")
    shot.get_by_role("radio", name="Pair", exact=True).click()
    expect(shot.locator(".lf-shotcomparison")).to_have_count(0)
    assert shot.locator(".lf-shotframe").first.evaluate(
        "(node, old) => node === old", first_frame
    )
    assert shot.locator(".lf-shotframe img").first.evaluate(
        "(node, old) => node === old", first_image
    )
    slider.click()
    expect(shot.locator(".lf-shotcomparison")).to_have_attribute(
        "data-lf-position", "1"
    )

    source = restate(serve.page_dir, page, source, {"focus": "500 200 200 200"})
    error = "focus 500,200 200×200 CSS px falls outside its captured images"
    expect(shot.locator(".lf-error")).to_contain_text(error)
    reported_browser_errors(page, error)
    expect(slider).to_be_focused()
    source = restate(
        serve.page_dir,
        page,
        source,
        {
            "before": large_src[0],
            "after": large_src[1],
            "density": "2",
            "focus": "300 200 200 200",
        },
    )
    expect(shot.locator(".lf-error")).to_have_count(0)
    expect(slider).to_be_focused()
    # Wait for the shot's Busy and async image decoding after recovery from refusal.
    rendered(page)
    expect(shot.locator(".lf-shotframe img").first).to_have_js_property(
        "naturalWidth", 1200
    )
    expect(shot.locator(".lf-shotframe img").last).to_have_js_property(
        "naturalWidth", 1200
    )
    # At 100% the 1200 px captures taken at 2× stand 600 CSS px wide.
    assert shot.locator(".lf-shotframe img").evaluate_all(
        """images => images.map(image =>
          [image.naturalWidth, image.naturalHeight, image.getBoundingClientRect().width])"""
    ) == [[1200, 1000, 600], [1200, 1000, 600]]

    pixels = shot.get_by_role("radio", name="Pixels", exact=True)
    pixels.click()
    mask = shot.locator(".lf-shot-pixel-mask")
    expect(mask).to_have_css("--lf-shot-pixels", re.compile(r"^url\("))
    painted = """node => ({
      ground: node.querySelector('.lf-shotpixels img').src,
      mask: node.querySelector('.lf-shot-pixel-mask').style.getPropertyValue('--lf-shot-pixels'),
    })"""
    previous = shot.evaluate(painted)
    # The new mask's encoding waits for its release, at a real asynchronous boundary.
    page.evaluate(
        """() => {
          const encode = OffscreenCanvas.prototype.convertToBlob;
          window.heldShotMasks = [];
          OffscreenCanvas.prototype.convertToBlob = async function(...args) {
            const blob = await encode.apply(this, args);
            await new Promise(resolve => window.heldShotMasks.push(resolve));
            return blob;
          };
          window.releaseShotMasks = () => {
            OffscreenCanvas.prototype.convertToBlob = encode;
            for (const release of window.heldShotMasks) release();
          };
        }"""
    )
    source = restate(serve.page_dir, page, source, {"after": large_src[0]}, wait=False)
    page.wait_for_function("window.heldShotMasks.length === 1")
    # The old mask leaves with the old frames rather than stand over the new ones.
    replaced = shot.evaluate(painted)
    assert replaced["ground"].endswith(large_src[0]), replaced
    assert replaced["mask"] == ""
    # A focus arriving while that pair's mask encodes asks for a pair of its own,
    # which is refused, and the shot draws no frames beside the refusal.
    source = restate(
        serve.page_dir, page, source, {"focus": "900 200 200 200"}, wait=False
    )
    error = "focus 900,200 200×200 CSS px falls outside its captured images"
    expect(shot.locator(".lf-error")).to_contain_text(error)
    reported_browser_errors(page, error)
    assert shot.evaluate(painted) == {"ground": "", "mask": ""}
    page.evaluate("window.releaseShotMasks()")
    # Correcting the focus alone recovers.
    source = restate(serve.page_dir, page, source, {"focus": "300 200 200 200"})
    expect(shot.locator(".lf-error")).to_have_count(0)
    expect(pixels).to_be_focused()
    expect(pixels).to_have_attribute("aria-checked", "true")
    expect(mask).to_have_css("--lf-shot-pixels", re.compile(r"^url\("))
    corrected = shot.evaluate(painted)
    assert corrected["mask"] and corrected["mask"] != previous["mask"]
    assert corrected["ground"] == shot.locator(
        '.lf-shotframe[data-lf-state="after"] img'
    ).evaluate("node => node.src")


def test_plain_check_reports_page_request_failures_but_ignores_optional_assets(
    browser, serve
):
    served = serve(
        FILM_PAGE.replace("</main>", '<img src="/page/missing-image.png"></main>'),
        page_files={
            "registry.json": json.dumps(FILM_DECLARATION),
            "film.js": 'import { label } from "./helper.js";\n'
            "export const paint = el => (el.textContent = label);\n",
            "helper.js": 'export const label = "loaded";\n',
            "widgets/lf-film.js": FILM_WIDGET,
            "widgets/lf-loader.js": CLEAN_LOADER,
        },
        media={"page/missing-image.png": solid_png(1, 1, (0, 0, 0))},
    )
    fail_helper = [True]

    def missing(request):
        path = urlsplit(request.path).path
        refused = path.endswith("/page/missing-image.png") or (
            fail_helper[0] and path.endswith("/page/helper.js")
        )
        if refused:
            request.send_error(404)
        return refused

    with faulting_proxy(served, missing) as url:
        failed = run_page_code(browser.unwatched, url)
        # The runtime's own report carries the error's stack; the check's refusal quotes
        # only the reason the page shows.
        assert {report.code for report in failed} == {"page-report"}, failed
        assert any(
            "<lf-film" in report.values["text"] and "TypeError" in report.values["text"]
            for report in failed
        ), failed

        fail_helper[0] = False
        assert run_page_code(browser.unwatched, url) == []

        # `page check --render` takes the same reading on the render check's first page,
        # and says no report again.
        fail_helper[0] = True
        folded = []
        reading = render_revision(browser.unwatched, url, page_code=folded)
        assert folded == failed
        # What the browser says of a request that failed stands beside it, in the browser's
        # own words. A run in Firefox draws in the machine's own Firefox, which logs nothing
        # for the missing image, or in Chrome where there is none.
        said = [
            f"{f.values['text']} {f.values.get('url', '')}" for f in reading.findings
        ]
        assert any("helper.js" in words for words in said), reading.findings
        if browser.browser_type.name != "firefox":
            assert any("missing-image.png" in words for words in said), reading.findings


def test_a_check_drawn_in_firefox_hears_what_one_in_chrome_does(bidi_firefox, serve):
    """`page check` draws a Firefox reader's page in Firefox, which hands the check no
    post's body. The page-code reading still hears
    the runtime's report of a script that throws, in the words the watcher gets, and the render check reads a page whose code
    passes to the end."""
    thrown = serve(
        leaf_page(
            "Throws",
            '<p id="words">Words.</p><script type="module">'
            'throw new Error("thrown by the page");</script>',
        )
    )
    found = run_page_code(bidi_firefox.unwatched, thrown)
    assert [f.code for f in found] == ["page-report"], found
    assert "thrown by the page" in found[0].values["text"], found

    clean = serve(leaf_page("Passes", '<p id="words">Words.</p>'))
    folded = []
    reading = render_revision(bidi_firefox.unwatched, clean, page_code=folded)
    assert (folded, reading.failures) == ([], []), reading.findings


def test_save_screens_in_firefox_handles_dual_scheme_page_with_iframe(
    bidi_firefox, serve
):
    """Firefox WebDriver BiDi rejects `emulate_media` on pages holding an iframe, so
    `save_screens` captures the alternate scheme in a fresh desktop context there and
    produces both light and dark screens."""
    url = serve(
        leaf_page(
            "Dual iframe",
            '<p id="words">Words.</p><iframe srcdoc="<p>Inner</p>"></iframe>',
        )
    )
    reading = render_revision(
        bidi_firefox.unwatched, url, save_screens_to=serve.page_dir
    )
    assert reading.failures == [], reading.findings
    into = (
        state_home()
        / "screens"
        / f"{serve.page_dir.name}-{page_key(serve.page_dir)[:12]}"
    )
    names = {shot.name for shot in into.iterdir()}
    assert {"desktop-1280px-1.png", "dark-1280px.png"} <= names, names
    assert lightness(into / "desktop-1280px-1.png") > 128
    assert lightness(into / "dark-1280px.png") < 128


def test_a_page_that_asks_for_missing_files_gets_its_screens_and_hears_of_each_once(
    browser, serve
):
    """The check opens the page again for its screens, where the browser reports the
    same missing files."""
    serve(
        leaf_page(
            "Missing files",
            """<p id="words">Words.</p><script type="module">
            const name = "missing";
            await fetch(`/page/${name}.json`);
            await import(`/page/${name}.js`);
            </script>""",
        )
    )
    ran = run_leaf("page", "check", serve.page_dir, "--render", check=False)
    report = json.loads(ran.stdout)
    errors = [f for f in report["findings"] if f["severity"] == "error"]
    assert sorted(
        (f["code"], f["values"].get("url", "").rpartition("/")[2]) for f in errors
    ) == [
        ("console-error", "missing.js"),
        ("console-error", "missing.json"),
        ("page-report", ""),
    ], report
    assert report["browser"]["screens"]["views"], report


@pytest.mark.parametrize("script", ["", "<script>throw Error('broken');</script>"])
def test_a_render_check_fails_a_page_that_fails_on_its_phone_screens(serve, script):
    """A module that throws only on a device with touch input leaves its widget drawn
    at the desktop window, where the render check reads the page, and failed on the
    phone the check opens for its phone screens. `page check --render` reports that
    as a failure in the page's own words, saying which screens the page was opened
    for, and saves no screens: the desktop screens it had taken by then leave the
    state home with the directory they were written to. A page whose own script throws
    at every window hears of the phone's failure in the same check, and of the script's
    once."""
    serve(
        leaf_page(
            "Touch only", f'<lf-touch-only id="touch-only"></lf-touch-only>{script}'
        ),
        packages=(),
        layer_registry={"lf-touch-only": TOUCH_ONLY},
        layer_widgets={
            "lf-touch-only.js": (WIDGET_FIXTURES / "touch-refusing.js").read_text()
        },
    )
    ran = run_leaf("page", "check", serve.page_dir, "--render", check=False)
    report = json.loads(ran.stdout)
    assert report["status"] == 1, report
    *said, failure = [f for f in report["findings"] if f["severity"] == "error"]
    assert [f["code"] for f in said] == (["page-report"] if script else []), report
    assert failure["code"] == "console-error", failure
    error = failure["values"]["text"]
    assert error.startswith(
        'opened for the phone screens, leaf: <lf-touch-only id="touch-only"> failed: '
    ), error
    assert "This module refuses touch" in error, error
    assert report["browser"]["ran"] == ["page code", "render check"], report
    assert "screens" not in report["browser"], report
    kept = state_home() / "screens"
    assert list(kept.iterdir()) == [], list(kept.iterdir())
