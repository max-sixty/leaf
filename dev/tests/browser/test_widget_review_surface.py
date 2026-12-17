"""Non-vacuous smoke checks for the `widget_review_surface` eval grader."""

import json
import subprocess

from conftest import LEAF_COMMAND

from leaf_dev import ROOT, arms, widget_review_surface

REGISTRY = {
    "lf-check-item": {
        "description": "Release-readiness sign-off check.",
        "attributes": {
            "properties": {
                "verdict": {"enum": ["approved", "blocked"]},
            },
            "required": ["id"],
        },
        "content": "markup",
        "verbs": {"mark": {"record": {"attr": "verdict"}}},
        "example": '<lf-check-item id="c1">Rollback tested</lf-check-item>',
    }
}


def _widget_source(
    *, guard_exhibit: bool = True, wire_anchored_comment_box: bool = True
) -> str:
    exhibit_branch = (
        """if (h.props.exhibit) {
      return drawRoot(h, (root) => root.children(drawAuthored(h, h.props.children ?? []), h.span.attr("data-lf-gen", "1").children("Approved")));
    }"""
        if guard_exhibit
        else ""
    )
    comment_handler = (
        "$.run(ComposeThread.make({}).pipe(Command.asNoop))"
        if wire_anchored_comment_box
        else "$.model"
    )
    return f"""import {{ Command, Html, Schema, UiSchema }} from "/vendor/effect-ui.js";
import {{
  defineWidget,
  drawAuthored,
  drawRoot,
  RecordAction,
  widgetProps,
}} from "/runtime/effect-widget.js";
import {{ ComposeThread, ThreadCards }} from "/runtime/threads.js";
import {{ pressAttributes }} from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({{
  Mark: {{ value: Schema.String }},
  Comment: {{}},
}});

const CheckItem = Html.component({{
  name: "CheckItem",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({{}}),
  message: Message,
}}).make({{
  init: () => ({{}}),
  update: {{
    Mark: ($, {{ value }}) =>
      $.run(
        RecordAction.make({{
          verb: "mark",
          detail: {{ value }},
          says: `Marked ${{value}}`,
        }}).pipe(Command.asNoop),
      ),
    Comment: ($) => {comment_handler},
  }},
  view: (h) => {{
    {exhibit_branch}
    const mark = h.props.state?.mark;
    const verdict = mark?.value ?? null;
    return drawRoot(h, (root) => root.children(
      drawAuthored(h, h.props.children ?? []),
      h.div.attr("data-lf-gen", "1").children(
        h.button
          .attrs(pressAttributes("answer"))
          .attr("aria-pressed", String(verdict === "approved"))
          .attr("aria-disabled", String(!mark?.available))
          .on("click", Message.Mark({{ value: "approved" }}))
          .children("Approve"),
        h.button
          .attrs(pressAttributes("answer"))
          .attr("aria-pressed", String(verdict === "blocked"))
          .attr("aria-disabled", String(!mark?.available))
          .on("click", Message.Mark({{ value: "blocked" }}))
          .children("Block"),
        h.button
          .attrs(pressAttributes("answer"))
          .on("click", Message.Comment())
          .children("Comment"),
      ),
      ThreadCards(h, {{ key: "threads", props: {{}} }}),
    ));
  }},
}});

export default defineWidget("lf-check-item", CheckItem);
"""


def _build_sample(
    tmp_path, *, guard_exhibit: bool = True, wire_anchored_comment_box: bool = True
):
    work = tmp_path / "sample"
    kit = work / "triage-kit"
    (kit / "widgets").mkdir(parents=True)
    (kit / "registry.json").write_text(json.dumps(REGISTRY))
    (kit / "widgets" / "lf-check-item.js").write_text(
        _widget_source(
            guard_exhibit=guard_exhibit,
            wire_anchored_comment_box=wire_anchored_comment_box,
        )
    )
    page = work / "page"
    state = work / "state"
    init = subprocess.run(
        [*LEAF_COMMAND, "page", "init", "--package", "./triage-kit", str(page)],
        cwd=work,
        env=arms.environment(XDG_STATE_HOME=str(state)),
        check=False,
        capture_output=True,
        text=True,
    )
    assert init.returncode == 0, init.stdout + init.stderr
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Release v2.14</title></head><body><main>"
        '<h1 id="title">Release v2.14</h1>'
        '<section id="checks"><h2 id="checks-h">Checks</h2>'
        '<lf-check-item id="c-rollback">Database migration rollback tested</lf-check-item>'
        "</section>"
        '<section id="legend"><h2 id="legend-h">Legend</h2>'
        '<lf-sample id="ex-sample" label="Approved check">'
        '<lf-check-item id="c-example" verdict="approved">Example approved check</lf-check-item>'
        "</lf-sample></section>"
        "</main></body></html>"
    )
    return work


def _grade(work) -> dict:
    return widget_review_surface.get_assert(
        "",
        {"providerResponse": {"metadata": {"work": str(work), "payload": str(ROOT)}}},
    )


def test_widget_review_surface_passes_clean_and_rejects_vacuous_failures(tmp_path):
    clean = _grade(_build_sample(tmp_path / "clean"))
    assert clean["pass"], clean

    # Without guarding on `h.props.exhibit`, the exhibit still renders pressable controls.
    unexhibited = _grade(_build_sample(tmp_path / "no-exhibit", guard_exhibit=False))
    assert not unexhibited["pass"], unexhibited
    assert "pressable controls" in unexhibited["reason"]

    # With a no-op Comment button, idle hidden anchored comment box nodes in the DOM must not pass.
    no_anchored_comment_box = _grade(
        _build_sample(
            tmp_path / "no-anchored-comment-box", wire_anchored_comment_box=False
        )
    )
    assert not no_anchored_comment_box["pass"], no_anchored_comment_box
    assert "visible Leaf anchored comment box" in no_anchored_comment_box["reason"]
