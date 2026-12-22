"""Every section a file cites by its words, as `tests/AGENTS.md`, "Races" does, is still
in the file it names. A citation is how code and guidance send a reader to the rule they
follow, so one naming a section that was renamed, moved or cut sends them nowhere."""

import os
import re

from interact_support import PLUGIN_ROOT, shipped_payload

# A citation names a Markdown file, as a path or a file name, and the section's words in
# double quotes after a comma: `tests/AGENTS.md`, "Races".
CITATION = re.compile(
    r"(?<![\w./-])((?:[\w.-]+/)*[\w.-]+\.md)`?(?:'s)?,\s*\\?\"([^\"\n]{2,160}?)\\?\""
)
CITED = re.compile(r"\.md`?(?:'s)?,")
# A citation wraps where its sentence does, in prose or behind a comment's marker, and in
# Python across two adjacent string literals. A path wraps after one of its slashes.
LITERALS_JOINED = re.compile(r"(['\"])[ \t]*\n[ \t]*\1")
WRAP = r"[ \t]*\n[ \t]*(?:#+|//+|\*|--|;+|>)?[ \t]*"
PATH_WRAP = re.compile("/" + WRAP)
LINE_WRAP = re.compile(WRAP)


def _words(text: str) -> str:
    """Text as a quotation of it reads: without inline markup, its spacing one space."""
    text = re.sub(r"[`*_\\]", "", text).replace("’", "'")
    return re.sub(r"\s+", " ", text).lower()


# A section's name: a heading, or the bold words that open a rule, as
# `- **Controls stay where the user aims.**` does.
SECTION = re.compile(
    r"^(?:#{1,6}[ \t]+(.+?)[ \t#]*|[ \t]*(?:[-*][ \t]+)?\*\*(.+?)\*\*.*)$", re.MULTILINE
)
# A quotation this long cites a sentence it quotes, wherever the sentence stands.
SENTENCE_WORDS = 6


def _reading(text: str) -> tuple[str, list[str]]:
    """A document's words, and the names of its sections."""
    return _words(text), [
        _words(heading or rule).strip().rstrip(".:")
        for heading, rule in SECTION.findall(text)
    ]


def _holds(reading: tuple[str, list[str]], quoted: str) -> bool:
    """Whether a document holds the section `quoted` names, or the sentence it quotes."""
    words, sections = reading
    quoted = _words(quoted).strip()
    if len(quoted.split()) >= SENTENCE_WORDS:
        return quoted in words
    return any(section.startswith(quoted) for section in sections)


def test_every_cited_section_is_in_the_file_it_names():
    """A citation names a file that exists, by its path from the citing file or the
    root or by a name some Markdown file's path ends with, and a section that file
    still names. A long quotation may instead quote a sentence from anywhere in the
    file, as a citation of a principle in `SOUL.md` does."""
    payload = {
        path.relative_to(PLUGIN_ROOT).as_posix(): path
        for path in shipped_payload()
        if path.is_file()
    }
    documents = sorted(name for name in payload if name.endswith(".md"))
    held: dict[str, tuple[str, list[str]]] = {}
    cited = 0
    stale = []
    for name, path in payload.items():
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if not CITED.search(text):
            continue
        text = LITERALS_JOINED.sub("", text)
        text = LINE_WRAP.sub(" ", PATH_WRAP.sub("/", text))
        for match in CITATION.finditer(text):
            document, quoted = match.groups()
            cited += 1
            near = os.path.normpath(os.path.join(os.path.dirname(name), document))
            named = [d for d in (near, os.path.normpath(document)) if d in payload] or [
                d for d in documents if d.endswith(f"/{document}")
            ]
            if not named:
                stale.append(f"{name}: {document} names no file")
                continue
            for d in named:
                if d not in held:
                    held[d] = _reading(payload[d].read_text(encoding="utf-8"))
            if not any(_holds(held[d], quoted) for d in named):
                stale.append(f'{name}: {document}, "{quoted}"')
    assert cited, "no section citations found"
    assert not stale, "citations of sections their file no longer names:\n" + "\n".join(
        stale
    )
