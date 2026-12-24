"""Parity checks for `leaf_dev.page_io` constants against the TypeScript server."""

import re

from leaf_dev import ROOT
from leaf_dev.page_io import IDENTITY_VARIABLES


def test_identity_variables_match_server_env():
    """Keep `page_io.IDENTITY_VARIABLES` aligned with `server/platform/env.ts`."""
    source = (ROOT / "server" / "platform" / "env.ts").read_text(encoding="utf-8")
    match = re.search(
        r"export const HARNESS_IDENTITY_ENV_VARS\s*=\s*\[(.*?)\]\s*as const;",
        source,
        re.DOTALL,
    )
    assert match is not None
    body = re.sub(r"//.*", "", match.group(1))
    server_vars = tuple(re.findall(r"""['"]([^'"]+)['"]""", body))
    assert IDENTITY_VARIABLES == server_vars
