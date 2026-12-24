"""HTTP request guards, loopback proxy-header trust, handover-key auth, and delivery headers.

Owns bounded JSON and media body decoding, loopback `X-Forwarded-*` header
trust, handover-key cookie verification, default cache-control policy, and
`Leaf-*` / CORS response headers.
"""

import hashlib
import json
import math
import secrets
from collections.abc import Callable, Mapping

from starlette.datastructures import Headers, MutableHeaders

from leaf.base.schema import KEY_COOKIE_MAX_AGE
from leaf.base.server import is_loopback
from leaf.source.runtime_selection import serving_runtime

# How deeply a POSTed body may nest its arrays and objects. What reads a body after the
# parse recurses: schema validation runs into the interpreter's recursion limit a few
# hundred levels down, and a log line is parsed again by every later reader, on
# whatever stack that reader has. Past the bound one of them would raise rather than
# answer, which the browser reads as a retryable fault and re-posts for the life of the
# tab. Leaf's own events nest a handful of levels.
MAX_POSTED_DEPTH = 64
# How many bytes a server reads of one POSTed body, JSON or an uploaded image.
MAX_POSTED_BYTES = 10 * 1024 * 1024
_TOO_LARGE = f"exceeds the {MAX_POSTED_BYTES // (1024 * 1024)} MiB limit"
TOO_DEEP = f"request body nests deeper than {MAX_POSTED_DEPTH} levels"
NOT_JSON = "request body must be sent as application/json"

# Every answer a Leaf server gives, on this machine or on leaf.page, may be stored by the
# user's own browser but is asked for again before each reuse, unless its address names
# its bytes (`http_assets.IMMUTABLE_CACHE_CONTROL`). Document and state answers carry no
# validator, so a load asks again and shows the page as it is now. While Chrome loads a
# document from its history, as on restoring tabs or on Back without the back/forward
# cache, it reuses stored answers without asking, so the page takes no state from a
# stored document and asks for it `no-store` (`browser/runtime/host/state-feed.ts`):
# else it would show answers as they stood at an earlier read. A document that may be
# stored lets Chrome and WebKit keep the whole page in their back/forward cache, so Back
# restores it at once, focus, selection and open disclosures included, and the runtime
# catches up from there.
# Chrome drops a page whose document says `no-store` once an answer to a fetch also says
# so or an HttpOnly cookie changes, as acting on a leaf.page page does.
#
# The stored copy outlives the visit in the browser's disk cache. Locally it holds what
# the page directory already holds in plain files, for the same user. On leaf.page it
# holds a visitor's images, drafts and compared versions, and Back shows the page to
# whoever next uses that browser profile. Answering `no-store` on leaf.page would keep
# them out; the maintainer chose an instant Back over that.
CACHE_CONTROL = "private, no-cache"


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


def parse_posted_json(body: bytes | None, content_type: str) -> tuple[dict, str | None]:
    """Decode one bounded JSON object body, or return its deterministic refusal.

    The body must say it is JSON. A browser lets a page of another origin send a form's
    types unasked, but asks this server before sending this one, and only a live sample's
    routes allow another origin (`sample_cors_headers`)."""
    if content_type.partition(";")[0].strip().lower() != "application/json":
        return {}, NOT_JSON
    if body is None:
        return {}, f"request body {_TOO_LARGE}"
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
        return {}, "request body must be a JSON object"
    return posted, None


def parse_uploaded_media(
    body: bytes | None, _content_type: str
) -> tuple[bytes, str | None]:
    """Validate one bounded uploaded image body, or return its deterministic refusal.
    `media.store_uploaded_media` judges its type, which is never one a form sends."""
    if body is None:
        return b"", f"image {_TOO_LARGE}"
    if not body:
        return b"", "image body is empty"
    return body, None


def key_cookie_name(token: str) -> str:
    """Share a cookie across same-key listeners without overwriting other keys.

    Cookies distinguish hosts but ignore ports. The name is derived from the
    key rather than a listener, so a keyless link to another page on this host
    works after one keyed arrival. Every same-host server receives the cookie
    regardless of its name; this does not isolate the key from other ports.
    """
    digest = hashlib.sha256(token.encode()).hexdigest()[:32]
    return f"lf_key_{digest}"


def check_key_authorization(
    token: str, query_token: str, cookies: Mapping[str, str], *, sent_by_user: bool
) -> tuple[bool, bool]:
    """Verify the handover key from the query or cookie.

    The cookie says whose browser asks. It doesn't say who sent the browser, since a
    tab another site sends here carries it too, and the page would then take the rest
    of what the user types or clicks as theirs. So the cookie counts only where
    `sent_by_user` holds: the request is a page's own fetch, which another site can't
    make with the cookie, or it opens a tab or frame at or from the page's own address,
    which another site can't know (`server.page_root`).

    Returns `(authorized, set_cookie)`: a query arrival earns a cookie so
    subsequent fetches and keyless reloads authenticate without the
    query string. Compares UTF-8 bytes so non-ASCII client input is refused as
    401 rather than raising `TypeError` in `secrets.compare_digest`.
    """
    expected = token.encode("utf-8")
    if secrets.compare_digest(query_token.encode("utf-8"), expected):
        return True, True
    if not sent_by_user:
        return False, False
    name = key_cookie_name(token)
    if any(
        secrets.compare_digest(cookies.get(candidate, "").encode("utf-8"), expected)
        for candidate in (name, f"__Secure-{name}")
    ):
        return True, False
    return False, False


def apply_loopback_proxy_headers(scope: dict) -> tuple[dict, str]:
    """Apply `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-Prefix`
    when the raw TCP peer is loopback (including IPv4-mapped `::ffff:127.0.0.1`
    on dual-stack `::` sockets).

    Uvicorn's default `ProxyHeadersMiddleware` rewrites `scope["client"]` from
    `X-Forwarded-For` before the app runs, hiding whether the TCP peer was local.
    Handling all three headers here with `proxy_headers=False` keeps one loopback
    trust check and leaves non-loopback peers untouched.
    """
    client = scope.get("client")
    if not client or not is_loopback(client[0]):
        return scope, ""
    headers = Headers(scope=scope)
    proto = (headers.get("x-forwarded-proto") or "").split(",", 1)[0].strip().lower()
    host = (headers.get("x-forwarded-host") or "").split(",", 1)[0].strip()
    prefix = (
        (headers.get("x-forwarded-prefix") or "").split(",", 1)[0].strip().rstrip("/")
    )
    if not prefix.startswith("/") or prefix.startswith("//"):
        prefix = ""
    if proto not in {"http", "https"} and not host:
        return scope, prefix
    updated = {**scope, "headers": list(scope.get("headers", ()))}
    if proto in {"http", "https"}:
        updated["scheme"] = proto
    if host:
        MutableHeaders(scope=updated)["host"] = host
    return updated, prefix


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
    scheme: str,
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
        framed_loopback = headers.get("Sec-Fetch-Dest") in {
            "iframe",
            "frame",
        } and host_header in {"127.0.0.1", "localhost"}
        base_name = key_cookie_name(token)
        # Lax, not Strict. A browser withholds a Strict cookie from a reload or a
        # restored tab whose entry another site opened, and iOS WebKit counts every
        # tab it restores after a relaunch as opened by another site, so a phone's
        # tab would be refused each time iOS reclaims the browser. Lax keeps the
        # key off the fetches, frames and form posts another site's page makes. It
        # rides on a tab another site sends here, and opens nothing there without the
        # page's address (`check_key_authorization`).
        if framed_loopback:
            cookie_name = base_name
            cookie_policy = "HttpOnly; SameSite=None; Secure; Partitioned"
        elif scheme == "https":
            # Separate `__Secure-` name keeps the HTTPS cookie off plain HTTP
            # without colliding with direct `http://host:port` pages on the same
            # host (RFC 6265bis forbids HTTP from overwriting a `Secure` cookie).
            cookie_name = f"__Secure-{base_name}"
            cookie_policy = "HttpOnly; SameSite=Lax; Secure"
        else:
            cookie_name = base_name
            cookie_policy = "HttpOnly; SameSite=Lax"
        out["Set-Cookie"] = (
            f"{cookie_name}={token}; Path=/; Max-Age={KEY_COOKIE_MAX_AGE}; "
            f"{cookie_policy}"
        )
    if body_unread:
        out["Connection"] = "close"
    # Data and media are distinct from executable page source. Strict MIME
    # handling keeps a response from becoming code merely because authored
    # JavaScript tries to import it.
    out["X-Content-Type-Options"] = "nosniff"
    return out


# Every answer under a sample's address carries this, with the permissions its frame's
# `sandbox` gives (`host/sample.ts`).
SAMPLE_POLICY = (
    "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox "
    "allow-modals allow-downloads allow-pointer-lock"
)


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
