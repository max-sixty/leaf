"""HTTP request guards, handover-key auth, CSP framing, and delivery headers.

Owns bounded JSON and media body decoding, handover-key cookie verification,
`frame-ancestors` CSP assembly, default cache-control policy, and `Leaf-*` /
CORS response headers.
"""

import hashlib
import json
import math
import re
import secrets
from collections.abc import Callable, Mapping
from pathlib import Path

from leaf.agents.presence import live_servers
from leaf.base.harness import frame_ancestors
from leaf.base.schema import KEY_COOKIE_MAX_AGE
from leaf.base.server import page_origin, running_server
from leaf.source.runtime_selection import serving_runtime
from leaf.source.structure import FRAME_ANCESTORS_CSP

# How deeply a POSTed body may nest its arrays and objects. What reads a body after the
# parse recurses: schema validation runs into the interpreter's recursion limit a few
# hundred levels down, and a log line is parsed again by every later reader, on
# whatever stack that reader has. Past the bound one of them would raise rather than
# answer, which the browser reads as a retryable fault and re-posts for the life of the
# tab. Leaf's own events nest a handful of levels.
MAX_POSTED_DEPTH = 64
TOO_DEEP = f"event nests deeper than {MAX_POSTED_DEPTH} levels"

# Every answer a Leaf server gives, on this machine or on leaf.page, may be stored but
# is asked for again before each reuse, unless its address names its bytes
# (`http_assets.IMMUTABLE_CACHE_CONTROL`). Document and state answers carry no
# validator, so a load asks again and shows the page as it is now. A document Chrome
# loads from its history, as on Back without the back/forward cache or on restoring
# tabs, reuses stored answers without asking, so a state answer names by `Vary` the
# request headers its body turns on: else that document, which holds no reading, would
# be handed a tail of a reading an earlier document held. Storing is what lets the
# browser keep the whole page in its back/forward cache, so Back restores it at once,
# focus, selection and open disclosures included, and the runtime catches up from
# there. Firefox keeps no page whose document said `no-store`, and Chrome drops one
# once a fetch also says so or an HttpOnly cookie changes, as acting on a leaf.page
# page does.
#
# The stored copy outlives the visit in the browser's disk cache. Locally it holds what
# the page directory already holds in plain files, for the same user. On leaf.page it
# holds a visitor's comments, replies and images, and Back shows them to whoever next
# uses that browser profile. Answering `no-store` on leaf.page would keep them out;
# the maintainer chose an instant Back over that.
CACHE_CONTROL = "no-cache"

# Valid exact CSP `frame-ancestors` source published by a local sidecar: an exact
# origin (`scheme://host[:port]`), never a wildcard (`*`), a bare scheme source
# (`http:`, `https:`, `file:`), or a bare IPv6 literal.
_CSP_ANCESTOR_ORIGIN = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*://[^\s;,*[\]]+$")


def _csp_frame_ancestor(origin: str) -> str | None:
    if not isinstance(origin, str):
        return None
    normalized = origin.strip()
    if _CSP_ANCESTOR_ORIGIN.fullmatch(normalized):
        return normalized
    return None


def _harness_frame_ancestors() -> list[str]:
    """Validated external origins reported by live desktop harness hosts."""
    return [
        valid
        for raw in frame_ancestors()
        if (valid := _csp_frame_ancestor(raw)) is not None
    ]


def _reject_json_constant(value: str) -> None:
    """Reject Python's non-standard NaN and infinity JSON extensions."""
    raise ValueError(f"invalid JSON constant {value}")


def _json_number[T: (int, float)](parse: Callable[[str], T]) -> Callable[[str], T]:
    """`parse` for a JSON number, refusing one past a double's range: a browser, and
    leaf.page's Worker, read it as infinity, which no schema here would refuse."""

    def read(text: str) -> T:
        value = parse(text)
        try:
            finite = math.isfinite(value)
        except OverflowError:
            finite = False
        if not finite:
            raise ValueError(f"JSON number {text} is past a double's range")
        return value

    return read


def _nests_deeper_than(value: object, limit: int) -> bool:
    """Whether parsed JSON holds an array or object more than `limit` levels down.

    Read a level at a time rather than by recursion, since the value has not been
    bounded yet."""
    level: list[object] = [value]
    for _ in range(limit):
        level = [
            child
            for held in level
            if isinstance(held, (dict, list))
            for child in (held.values() if isinstance(held, dict) else held)
        ]
    return any(isinstance(held, (dict, list)) for held in level)


def parse_posted_json(body: bytes | None) -> tuple[dict, str | None]:
    """Decode one bounded JSON object body, or return its deterministic refusal."""
    if body is None:
        return {}, "event exceeds the 10 MiB limit"
    try:
        posted = json.loads(
            body,
            parse_constant=_reject_json_constant,
            parse_float=_json_number(float),
            parse_int=_json_number(int),
        )
    except RecursionError:
        # The parser's own stack ran out, far deeper than the bound.
        return {}, TOO_DEEP
    except ValueError:
        return {}, "invalid JSON"
    if _nests_deeper_than(posted, MAX_POSTED_DEPTH):
        return {}, TOO_DEEP
    if not isinstance(posted, dict):
        return {}, "event must be a JSON object"
    return posted, None


def parse_uploaded_media(body: bytes | None) -> tuple[bytes, str | None]:
    """Validate one bounded uploaded image body, or return its deterministic refusal."""
    if body is None:
        return b"", "image exceeds the 10 MiB limit"
    if not body:
        return b"", "image body is empty"
    return body, None


def key_cookie_name(token: str) -> str:
    """Share a cookie across same-key listeners without overwriting other keys.

    Cookies distinguish hosts but ignore ports. The name is derived from the
    key rather than a listener, so a plain link to another page on this host
    works after one keyed arrival. Every same-host server receives the cookie
    regardless of its name; this does not isolate the key from other ports.
    """
    digest = hashlib.sha256(token.encode()).hexdigest()[:32]
    return f"lf_key_{digest}"


def check_key_authorization(
    token: str, query_token: str, cookies: Mapping[str, str]
) -> tuple[bool, bool]:
    """Verify the handover key from the query or cookie.

    Returns `(authorized, set_cookie)`: a query arrival earns a cookie so
    subsequent relative fetches and bare-URL reloads authenticate without the
    query string. Compares UTF-8 bytes so non-ASCII client input is refused as
    401 rather than raising `TypeError` in `secrets.compare_digest`.
    """
    expected = token.encode("utf-8")
    if secrets.compare_digest(query_token.encode("utf-8"), expected):
        return True, True
    if secrets.compare_digest(
        cookies.get(key_cookie_name(token), "").encode("utf-8"), expected
    ):
        return True, False
    return False, False


def frame_ancestors_csp(
    headers: Mapping[str, str], page_dir: Path | None, server_id: str
) -> str:
    """Who may frame this page's documents (validation.md, "Delivery policy").

    The page's running server also admits every other live Leaf server under
    the state home's key, read at each framed document so a server started
    after this one can frame it. That reading costs each live server a lease
    and record read, so a top-level navigation, which has no ancestors to
    admit, skips it; the browser alone sets `Sec-Fetch-Dest`. A server at a bare
    IPv6 address is left out, since CSP's source grammar has no IPv6 literal and
    Chromium logs one as an error on every framed document. Any other server
    over the page, such as a temporary one with a key of its own, and leaf.page
    admit only their own origin."""
    if page_dir is None or headers.get("Sec-Fetch-Dest") == "document":
        return FRAME_ANCESTORS_CSP
    own = running_server(page_dir)
    if own is None or own["server_id"] != server_id:
        return FRAME_ANCESTORS_CSP
    page = page_dir.resolve()
    origins = {
        page_origin(service["host"], service["port"])
        for candidate, _row, service in live_servers()
        if candidate != page and ":" not in service["host"]
    }
    # Live desktop harness hosts that embed Leaf pages inside a sidecar pane
    # report their exact webview and host origins through `frame_ancestors()`;
    # admit only validated origins, never a wildcard.
    origins.update(_harness_frame_ancestors())
    return " ".join([FRAME_ANCESTORS_CSP, *sorted(origins)])


def delivery_headers(
    *,
    path: str,
    headers: Mapping[str, str],
    response_layer: str,
    server_id: str,
    release: str | None,
    token: str | None,
    set_cookie: bool,
    body_unread: bool,
) -> dict[str, str]:
    """What every response carries, whichever route it came from.

    Answered or refused, a response passes through here exactly once, so the
    delivery identity and the key cookie have one writer rather than one per
    route that remembers them.
    """
    out: dict[str, str] = {}
    if path.startswith(("/api/", "/versions/", "/revisions/")) or path in {
        "/registry.json",
        "/",
    }:
        out["Leaf-Layer"] = response_layer
        out["Leaf-Server"] = server_id
        if release is None:
            out["Leaf-Runtime"] = serving_runtime().identity
    if set_cookie:
        assert token is not None
        host_header = (headers.get("Host") or "").split(":", 1)[0].lower()
        framed_sidecar = (
            bool(_harness_frame_ancestors())
            and headers.get("Sec-Fetch-Dest") in {"iframe", "frame"}
            and host_header in {"127.0.0.1", "localhost"}
        )
        cookie_policy = (
            "HttpOnly; SameSite=None; Secure; Partitioned"
            if framed_sidecar
            else "HttpOnly; SameSite=Strict"
        )
        out["Set-Cookie"] = (
            f"{key_cookie_name(token)}={token}; Path=/; Max-Age={KEY_COOKIE_MAX_AGE}; "
            f"{cookie_policy}"
        )
    if body_unread:
        out["Connection"] = "close"
    # Data and media are distinct from executable page source. Strict MIME
    # handling keeps a response from becoming code merely because authored
    # JavaScript tries to import it.
    out["X-Content-Type-Options"] = "nosniff"
    return out


def sample_cors_headers(request_headers: Mapping[str, str]) -> dict[str, str]:
    """Headers allowing an opaque child-capability frame to read every HTTP result.

    This includes revoked capabilities and faults: a late native request must
    receive the HTTP result rather than an opaque browser CORS failure.
    """
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
        "Access-Control-Allow-Headers": request_headers.get(
            "Access-Control-Request-Headers", "*"
        ),
        "Access-Control-Expose-Headers": "*",
        "Referrer-Policy": "no-referrer",
    }
