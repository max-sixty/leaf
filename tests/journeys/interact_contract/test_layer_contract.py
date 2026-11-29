"""Tests scheduled by the measured cost of their boundary."""

import json

import pytest
from interact_support import found
from model.interact_contract import vocabulary
from model.interact_contract.test_layer_contract import init_notes

from leaf.base import state as cleanup_model
from leaf.source import vocabulary as vocabulary_model


@pytest.mark.parametrize("key", ["kinds", "ownership", "protocol"])
def test_the_kernel_event_contract_is_not_a_layer_extension(page_dir, tmp_path, key):
    """A layer cannot change the event kinds, their ownership, or the protocol
    numbering them, so every page's vocabulary carries the kernel's of the Leaf
    reading it, and `page init` says the layer's value has no effect."""
    overlay = tmp_path / ".leaf"
    overlay.mkdir(parents=True)
    registry = vocabulary(page_dir)
    if key == "kinds":
        registry["$events"][key]["signal"] = registry["$events"][key]["error"]
    elif key == "ownership":
        registry["$events"][key]["browser_discard"] = []
    else:
        # Equal to a protocol of 1 in Python, and still not the kernel's number.
        registry["$events"][key] = True
    (overlay / "registry.json").write_text(json.dumps(registry))
    shipped = cleanup_model.kernel_registry()["$events"][key]

    assert found(init_notes(page_dir), "fixed-events", key=key)
    assert vocabulary_model.load_registry(page_dir)["$events"][key] == shipped

    (overlay / "registry.json").write_text(json.dumps({"$events": {key: None}}))
    assert found(init_notes(page_dir), "fixed-events", key=key)
    assert vocabulary_model.load_registry(page_dir)["$events"][key] == shipped
