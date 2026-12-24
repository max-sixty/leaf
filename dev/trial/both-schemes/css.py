"""Characters of CSS in each kept page: its `<style>` elements, style attributes and `.css`.

uv run --frozen python dev/trial/both-schemes/css.py
"""

import re
from pathlib import Path

for page in sorted((Path(__file__).resolve().parent / "pages").iterdir()):
    html = (page / "index.html").read_text()
    sheets = "".join(re.findall(r"<style[^>]*>(.*?)</style>", html, re.S))
    sheets += "".join(p.read_text() for p in page.rglob("*.css"))
    inline = "".join(re.findall(r'\sstyle="([^"]*)"', html))
    print(page.name, "sheets", len(sheets), "inline", len(inline),
          "light-dark()", sheets.count("light-dark("),
          "color-scheme", re.findall(r"color-scheme:\s*([^;}]+)", sheets),
          "theme", re.findall(r"<(?:html|body|meta)[^>]*theme[^>]*>", html))  # fmt: skip
