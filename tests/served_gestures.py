"""The server's reading of each gesture in `gesture_cases.json`, before and after.

A case is a log on the table's one page, a gesture the browser sends, and the paths at
which the browser's prediction of the gesture may differ from the server's reading of
it (`runtime/gesture-predictions.test.mjs`, which runs this). The log is written as
`model_folds.served_reading` takes it, whose ids run `e1`, `e2`, … in order, and the
gesture as the browser posts it, which takes the next id. Both go through the door the
page server admits through, so a case the server would refuse fails here. The gesture
carries an attempt, as every gesture the browser sends does, and its receipt in the log
carries it back.
"""

import json
from pathlib import Path

from interact_support import model_layer
from model_folds import leaf_page, served_reading

ATTEMPT = "gesture-case-attempt"


def build() -> dict:
    table = json.loads(Path(__file__).with_name("gesture_cases.json").read_text())
    page = leaf_page("Gesture cases", table["page"])
    cases = []
    for case in table["cases"]:
        gesture = {**case["gesture"], "attempt": ATTEMPT}
        cases.append(
            {
                "id": case["id"],
                "gesture": gesture,
                "differs": case.get("differs", []),
                "fails": case.get("fails", []),
                "before": served_reading(page, case["log"]),
                "after": served_reading(page, [*case["log"], gesture]),
            }
        )
    return {
        # The vocabulary the browser captures the page under, as a page fetches it.
        "registry": {**model_layer(), "$layer": {"generation": "gesture-cases"}},
        "page": table["page"],
        "cases": cases,
    }


if __name__ == "__main__":
    print(json.dumps(build()))
