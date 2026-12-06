"""Tests scheduled by the measured cost of their boundary."""

from interact_support import check_findings, found
from model.interact_contract import declare_vocabulary, vocabulary


def test_an_asking_instance_needs_the_id_its_declaration_leaves_optional(page_dir):
    """A widget that asks only where an attribute says so may leave `id` out of
    `required`, since an instance that doesn't ask needs none. `page check` refuses an
    instance that asks without one, where it stands."""
    registry = vocabulary(page_dir)
    widgets = page_dir / "page" / "widgets"
    widgets.mkdir(parents=True, exist_ok=True)
    (widgets / "lf-idless-decision.js").write_text("export function upgrade() {}\n")
    registry["lf-idless-decision"] = {
        "description": "A decision without an address.",
        "attributes": {"properties": {"open": {"type": "boolean"}}},
        "content": "markup",
        "awaits": {
            "when": {"open": [True]},
            "value": "answer",
        },
        "verbs": {"answer": {"detail": {}, "unit": "widget"}},
    }
    declare_vocabulary(page_dir, registry)
    source = page_dir / "index.html"
    authored = source.read_text()

    def check_with(decision: str) -> tuple[int, list]:
        source.write_text(authored.replace("</main>", f"{decision}</main>"))
        return check_findings(page_dir)

    status, findings = check_with("<lf-idless-decision>Shipped.</lf-idless-decision>")
    assert status == 0, findings
    status, findings = check_with("<lf-idless-decision open>Ship?</lf-idless-decision>")
    assert status != 0
    assert found(findings, "needs-id", "<lf-idless-decision>", role="awaits")
