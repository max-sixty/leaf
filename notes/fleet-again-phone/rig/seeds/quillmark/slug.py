"""Heading slugs for links."""
import re


def slugify(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower())


def unique(slugs: list[str]) -> list[str]:
    seen: dict[str, int] = {}
    out = []
    for slug in slugs:
        n = seen.get(slug, 0)
        seen[slug] = n + 1
        out.append(slug if n == 0 else f"{slug}-{n}")
    return out
