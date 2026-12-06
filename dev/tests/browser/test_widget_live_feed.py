"""Non-vacuous smoke checks for the `widget_live_feed` eval grader."""

import json
import subprocess

from conftest import LEAF_COMMAND

from leaf_dev import ROOT, arms, widget_live_feed

CLEAN_CSS = """lf-event-feed {
  display: block;
  container-type: inline-size;
  max-block-size: 12rem;
  overflow-y: auto;
}
lf-event-feed .row {
  display: flex;
  gap: 0.5rem;
  padding: 0.5rem 0;
}
@container (inline-size < 30rem) {
  lf-event-feed .row {
    flex-direction: column;
  }
}
"""


def _build_feed_sample(
    tmp_path,
    *,
    bound: str | None = "end",
    css: str = CLEAN_CSS,
    row_count: int = 12,
    use_age: bool = True,
):
    work = tmp_path / "sample"
    kit = work / "ops-kit"
    kit.mkdir(parents=True)
    decl: dict = {
        "description": "Bounded deployment event feed.",
        "content": "markup",
        "example": '<lf-event-feed id="f1"></lf-event-feed>',
    }
    if bound is not None:
        decl["bound"] = bound
    (kit / "registry.json").write_text(json.dumps({"lf-event-feed": decl}))
    (kit / "defaults.css").write_text(css)
    page = work / "page"
    state = work / "state"
    init = subprocess.run(
        [*LEAF_COMMAND, "page", "init", "--package", "./ops-kit", str(page)],
        cwd=work,
        env=arms.environment(XDG_STATE_HOME=str(state)),
        check=False,
        capture_output=True,
        text=True,
    )
    assert init.returncode == 0, init.stdout + init.stderr
    rows = "\n".join(
        f'<div class="row"><span>deploy #{i}</span>'
        + (
            f'<lf-age datetime="2026-12-05T20:{i:02d}:00Z"></lf-age>'
            if use_age
            else f"<span>{i}m ago</span>"
        )
        + "</div>"
        for i in range(row_count)
    )
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Deployments</title></head><body><main>"
        f'<h1 id="title">Deployments</h1><lf-event-feed id="feed">{rows}</lf-event-feed>'
        "</main></body></html>"
    )
    return work


def _grade(work) -> dict:
    return widget_live_feed.get_assert(
        "",
        {"providerResponse": {"metadata": {"work": str(work), "payload": str(ROOT)}}},
    )


def test_widget_live_feed_passes_clean_and_rejects_broken(tmp_path):
    clean = _grade(_build_feed_sample(tmp_path / "clean"))
    assert clean["pass"], clean

    no_cq = _grade(
        _build_feed_sample(
            tmp_path / "no-cq",
            css="lf-event-feed { display: block; max-block-size: 12rem; overflow-y: auto; }\n",
        )
    )
    assert not no_cq["pass"], no_cq
    assert "@container" in no_cq["reason"]

    no_bound = _grade(_build_feed_sample(tmp_path / "no-bound", bound=None))
    assert not no_bound["pass"], no_bound
    assert "bound" in no_bound["reason"]

    no_age = _grade(_build_feed_sample(tmp_path / "no-age", use_age=False))
    assert not no_age["pass"], no_age
    assert "lf-age" in no_age["reason"]
