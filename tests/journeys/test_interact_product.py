"""Version corpus, registry, message, and export tests."""

import contextlib
import json
import re
import urllib.request
from urllib.parse import urljoin

import click
import pytest
from interact_support import (
    PAGE,
    ROOT,
    append_carried_log_record,
    page_packages,
    response_reference,
    served_thread,
    stamp_version,
)
from leaf_support import read_events, run_leaf
from render_harness import TOKEN

from leaf_dev.example_data import authored_sources, named_source, seed_log
from leaf_dev.page_fixtures import (
    prepare_page,
    read_event_lines,
    read_fixture,
)


def prepared_by(*args: str, input_text: str | None = None) -> None:
    """The `LeafRunner` that runs the `leaf` command."""
    run_leaf(*args, input=input_text)


def test_a_settled_group_keeps_an_id_but_an_unreferenced_group_may_leave(page_dir):
    """A settled group needs an id for its disclosure state, as every group does,
    but the whole unreferenced group may leave a later revision."""
    unnamed = (
        '<lf-options settled><lf-option id="o1" label="A"><strong>A</strong>'
        "</lf-option></lf-options>"
    )
    (page_dir / "index.html").write_text(PAGE.replace("</main>", unnamed + "</main>"))
    refused = run_leaf("page", "check", page_dir, check=False)
    assert refused.returncode != 0
    assert [
        finding["values"]["keyword"]
        for finding in json.loads(refused.stdout)["findings"]
        if finding["code"] == "attribute-schema"
    ] == ["required"]

    group = (
        '<lf-group id="pick-decision" label="Which one?">'
        '<h2 id="pick-decision-h">Which one?</h2><lf-options id="pick"{}>'
    )
    group += '<lf-option id="opt-a" label="A"{}><strong>A</strong></lf-option>'
    group += '<lf-option id="opt-b" label="B"><strong>B</strong></lf-option></lf-options></lf-group>'
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", group.format("", "") + "</main>")
    )
    stamp_version(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", group.format(" settled", " selected") + "</main>")
    )
    run_leaf("page", "check", page_dir)

    (page_dir / "index.html").write_text(PAGE)
    run_leaf("page", "check", page_dir)


PAGE_FIXTURES = (
    *authored_sources(),
    *sorted((ROOT / "notes").glob("**/*.html")),
)


# One case per fixture, named by its path since notes each keep a `playground.html`, so
# every fixture that fails is reported rather than only the first, and the cases spread
# across workers rather than holding one for the whole tree.
@pytest.mark.parametrize(
    "example",
    (*PAGE_FIXTURES, "corpus"),
    ids=[
        example.relative_to(ROOT).with_suffix("").as_posix()
        for example in PAGE_FIXTURES
    ]
    + ["corpus"],
)
def test_page_fixtures_pass_check(example, tmp_path, monkeypatch, initialized_page):
    """Every page fixture in the tree passes the real check: each public example and
    developer feature fixture, and each playground a note previews. A note's page
    is built by nothing else before a user asks for it, so without this a
    playground that names media it never committed stays green until preview
    refuses it."""
    if example == "corpus":
        example = named_source("corpus")
    monkeypatch.chdir(tmp_path)  # keep the project layer out of the overlay
    fixture = read_fixture(example)
    d = initialized_page(
        tmp_path / "page", fixture.packages, reading="reading" in fixture.packages
    )

    def checked(version):
        result = run_leaf("page", "check", d, check=False)
        assert result.returncode == 0, f"{version.name}: {result.stdout}{result.stderr}"

    # Every authored version, not only the current one: a fault in a prior
    # version stops preview and the site build, a slow way to hear it.
    prepare_page(
        d,
        fixture,
        prepared_by,
        initialize=False,
        each_version=checked,
    )


def test_every_seeded_fragment_passes_the_door_it_never_came_through(
    tmp_path, monkeypatch
):
    """A hand-written seed is the one markup in the product no gate has read.

    Markup reaches a page two ways. A version goes through `page check`. An
    event's `markup` goes through `leaf thread reply`, which validates it before it
    joins the append-only log, so that door is the last moment anything about it can
    be fixed before the user reads it. An example's companion log is neither: it is
    written into the repository by hand, and the append door it goes through reads
    the event, not its markup. From there `leaf-dev site build` publishes it to
    leaf.page, `serve` lays it into every browser sweep, and `leaf-dev preview`
    serves it live. `page check` reads such a log only for ids colliding
    with the version's.

    So the seed is put through the real door rather than through a list of checks
    copied out of it — that door is where a check lands, and a second gate spelling
    out today's list is the one that goes on not asking whatever the first learns
    to. `/media/nope.png` in a seeded `lf-shot` is the shape of what it would catch:
    refused in a version, and until recently accepted in a reply. No seed carries one
    today, which is what a floor is for."""
    monkeypatch.chdir(tmp_path)  # keep the project layer out of the overlay
    seeded = [p for p in authored_sources() if p.with_suffix(".jsonl").exists()]
    assert seeded, "no example ships a log; this gate is reading nothing"
    read = 0
    for example in seeded:
        # Only messages carrying HTML or questions exercise this door. Plain
        # threads are covered by the complete fixture check.
        fragments = [
            event
            for event in read_event_lines(seed_log(example))
            if re.search(r"<[a-z]", event.get("text", "")) or event.get("question")
        ]
        if not fragments:
            continue
        d = tmp_path / f"door-{example.stem}"
        # Published, because the door is only open on a page a user could be
        # holding — which is the state every one of these seeds is written for.
        # The seed itself stays out: its fragments go through the door below.
        prepare_page(d, read_fixture(example), prepared_by, seed_log=False)
        opened = run_leaf(
            *("thread", "create", d, "--title", "Agent thread"),
            *("--text", "what a user would ask"),
        )
        root = json.loads(opened.stdout)["id"]
        for event in fragments:
            read += 1
            run_leaf(
                "thread",
                "reply",
                d,
                root,
                "--text",
                event["text"],
                *(["--question"] if event.get("question") else []),
            )
    assert read, (
        "no seeded event carries HTML or a question, so this read nothing — see "
        "examples/AGENTS.md on what a log is for"
    )


def test_reply_validates_widget_markup(page_dir):
    """The current layer checks replies; older layers do not constrain their markup."""

    def init(*packages):
        run_leaf(
            "page",
            "init",
            page_dir,
            *(arg for package in packages for arg in ("--package", package)),
        )

    # An earlier version under a layer without `diagram`'s lf-diagram.
    init(*(package for package in page_packages() if package != "diagram"))
    stamp_version(page_dir)
    init(*page_packages())
    stamp_version(page_dir)
    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "hm"}
    )

    def reply(markup):
        return run_leaf(
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c1"),
            "--text",
            f"See:\n\n{markup}",
            check=False,
        )

    bad = reply('<lf-diagram id="f">\n<pre>graph LR</pre><b>x</b></lf-diagram>')
    assert bad.returncode != 0
    assert (
        'its body is one <pre> (escape < and >) or <script type="text/plain"> holding the text'
        in json.loads(bad.stdout)["error"]
    )
    script_in_reply = reply(
        '<lf-diagram id="f-raw">\n<script type="text/plain">\ngraph LR\n  A --> B\n</script></lf-diagram>'
    )
    assert script_in_reply.returncode != 0
    assert (
        'a thread message can\'t hold a <script type="text/plain"> body'
        in json.loads(script_in_reply.stdout)["error"]
    )
    good = reply('<lf-diagram id="f">\n<pre>\ngraph LR\n  A --> B\n</pre></lf-diagram>')
    assert good.returncode == 0, good.stdout + good.stderr
    event = read_events(page_dir)[-1]
    assert event["kind"] == "reply"
    assert event["author"] == "agent"
    assert event["text"].startswith("See:\n\n<lf-diagram")


def test_a_seed_no_writer_could_send_stops_the_page_it_seeds(tmp_path, monkeypatch):
    """An example's companion log enters through the append door, so a seed in a
    shape no real page holds fails the build that lays it in, rather than reaching
    the site and every sweep. A line copied from a stored log is that shape: it
    carries what admission derives, which goes stale as the contract moves. A
    line separator inside a message stays inside it."""
    monkeypatch.chdir(tmp_path)  # keep the project layer out of the overlay
    source = tmp_path / "seeded.html"
    source.write_text(PAGE)
    stored = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Why this plan?\u2028Spring is soon.",
        "anchor": {"element": "plan"},
        "attention": True,
    }
    source.with_suffix(".jsonl").write_text(
        json.dumps(stored, ensure_ascii=False) + "\n"
    )
    with pytest.raises(click.ClickException, match="attention"):
        prepare_page(tmp_path / "page", read_fixture(source), prepared_by)
    del stored["attention"]
    source.with_suffix(".jsonl").write_text(
        json.dumps(stored, ensure_ascii=False) + "\n"
    )
    page = tmp_path / "admitted"
    prepare_page(page, read_fixture(source), prepared_by)
    [seeded] = [e for e in read_events(page) if e["kind"] == "comment"]
    assert seeded["attention"] is True
    assert seeded["text"] == stored["text"]


def test_the_wire_ships_a_message_as_logged(page_dir, _bun_leaf_host):
    """The wire adds nothing to the log: text is Markdown the page's vendored runtime
    renders (test_render holds that side), markup is the fragment the CLI gate
    validated, and the only vocabulary a page's frozen layer has to keep speaking is
    the log's own, which $events stamps."""
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "c1",
            "author": "user",
            "text": "two things:\n\n- one\n- **two**",
        },
    )
    run_leaf(
        "thread",
        "reply",
        "--done",
        response_reference(page_dir, "c1"),
        "--text",
        'Fixed in `poll()`.\n\n<lf-diagram id="fix">\n<pre>\ngraph LR\n  A --> B\n</pre></lf-diagram>',
    )
    with contextlib.closing(_bun_leaf_host.serve(page_dir)) as server:
        address = urljoin(server.url, f"api/state?t={TOKEN}")
        with urllib.request.urlopen(address) as answer:
            state = json.load(answer)
    [thread] = served_thread(state["browser"])["threads"]
    comment, reply = thread["msgs"]
    assert comment["text"] == "two things:\n\n- one\n- **two**"
    assert reply["text"].startswith("Fixed in `poll()`.\n\n<lf-diagram")
    assert {event["id"] for event in state["events"]}.isdisjoint(
        {comment["id"], reply["id"]}
    )
