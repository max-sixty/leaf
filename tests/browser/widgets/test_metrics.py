"""How `lf-metric` lays its readings out where the page gives it little room or runs right
to left."""

from render_harness import leaf_page, open_page, resized

from leaf.records import page_data as page_data_model


def test_a_metric_reads_in_order_on_a_right_to_left_phone(browser, serve):
    url = serve(
        leaf_page(
            "metrics",
            '<h1 id="t">Readings</h1><div dir="rtl"><div id="figures">'
            + "".join(
                f'<p><lf-metric source="ops" key="{key}"></lf-metric></p>'
                for key in ("loss", "wait")
            )
            + '</div><table><tbody><tr><th scope="row">'
            + "name " * 30
            + '</th><td>12</td><td><lf-metric source="ops" key="loss" view="spark">'
            "</lf-metric></td></tr></tbody></table></div>",
        ),
        packages=["monitoring"],
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "ops",
        {
            "at": "2026-12-11T09:15:35Z",
            "metrics": {
                "loss": {"value": -1234, "unit": "£"},
                "wait": {"value": 0.084, "unit": "s"},
            },
        },
    )
    page = open_page(browser, url)
    resized(page, 390, 844)
    read = page.evaluate("""() => {
      const inOrder = (figure) => {
        const walk = document.createTreeWalker(figure, NodeFilter.SHOW_TEXT);
        const lefts = [];
        while (walk.nextNode())
          for (let n = 0; n < walk.currentNode.length; n++) {
            const range = document.createRange();
            range.setStart(walk.currentNode, n);
            range.setEnd(walk.currentNode, n + 1);
            lefts.push(range.getBoundingClientRect().left);
          }
        return lefts.every((left, n) => !n || left >= lefts[n - 1]);
      };
      const spark = document.querySelector("td lf-metric");
      return {
        figures: [...document.querySelectorAll("#figures .lf-metric-value")].map(
          (figure) => [figure.textContent, inOrder(figure)]),
        said: spark.textContent,
        inside: spark.firstElementChild.getBoundingClientRect().bottom <=
          spark.getBoundingClientRect().bottom + 1,
      };
    }""")
    assert read == {
        "figures": [["-1,234£", True], ["84\u00a0ms", True]],
        "said": "no data",
        "inside": True,
    }
