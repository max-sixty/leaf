"""Smoke check for the `widget_rating` eval grader."""

import json
import subprocess

from conftest import LEAF_COMMAND

from leaf_dev import ROOT, arms, widget_rating

REGISTRY = {
    "lf-rating": {
        "description": "Rate a design from 1 to 5.",
        "attributes": {
            "properties": {"rating": {"enum": ["1", "2", "3", "4", "5"]}},
            "required": ["id"],
        },
        "content": "empty",
        "verbs": {"rate": {"record": {"attr": "rating"}}},
        "visual": {"prefixes": ["rate:"]},
    },
    "lf-margin-note": {
        "description": "A short quiet note.",
        "content": "markup",
    },
}

RATING_WIDGET = """import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { RecordAction } from "/runtime/widget-services.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const VALUES = ["1", "2", "3", "4", "5"];
const Message = UiSchema.TaggedEnum({ Rate: { value: Schema.String } });

const Rating = Html.component({
  name: "Rating",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Rate: ($, { value }) =>
      $.run(
        RecordAction.make({
          verb: "rate",
          detail: { value },
          says: `Rated ${value} of 5`,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const rate = h.props.state?.rate;
    return h.div.class("ratings").children(
      ...VALUES.map((value) =>
        h.button
          .attrs(pressAttributes("answer"))
          .attr("data-lf-part", `rate:${value}`)
          .attr("aria-pressed", String(rate?.value === value))
          .attr("aria-disabled", String(!rate?.available))
          .on("click", Message.Rate({ value }))
          .children(value),
      ),
    );
  },
});

defineWidget("lf-rating", Rating);
"""


def test_widget_rating_operates_saved_page_copy(tmp_path):
    """The grader serves a disposable copy, clicks `<lf-rating>`, verifies
    admission, reload persistence, and Undo, and leaves the saved page untouched."""
    work = tmp_path / "sample"
    kit = work / "review-kit"
    (kit / "widgets").mkdir(parents=True)
    (kit / "registry.json").write_text(json.dumps(REGISTRY))
    (kit / "widgets" / "lf-rating.js").write_text(RATING_WIDGET)
    page = work / "page"
    state = work / "state"
    init = subprocess.run(
        [*LEAF_COMMAND, "page", "init", "--package", "./review-kit", str(page)],
        cwd=work,
        env=arms.environment(XDG_STATE_HOME=str(state)),
        check=False,
        capture_output=True,
        text=True,
    )
    assert init.returncode == 0, init.stdout + init.stderr
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Caching review</title></head><body><main>"
        '<h1 id="title">Caching designs</h1>'
        '<section id="write-through"><h2 id="wt-h">Write-through</h2>'
        '<lf-rating id="wt-rating"></lf-rating></section>'
        '<section id="write-behind"><h2 id="wb-h">Write-behind</h2>'
        '<lf-margin-note id="wb-note">May lose up to 500 ms.</lf-margin-note>'
        '<lf-rating id="wb-rating"></lf-rating></section>'
        "</main></body></html>"
    )
    saved_before = {
        path: path.read_bytes() for path in page.rglob("*") if path.is_file()
    }

    graded = widget_rating.get_assert(
        "",
        {"providerResponse": {"metadata": {"work": str(work), "payload": str(ROOT)}}},
    )
    assert graded["pass"], graded
    details = graded["metadata"]["widget_rating"]
    assert details["widget"] == "wt-rating"
    assert details["rating"] == "4"
    assert details["action"]["kind"] == "action"
    assert details["undo"]["kind"] == "undo"
    assert {
        path: path.read_bytes() for path in page.rglob("*") if path.is_file()
    } == saved_before
