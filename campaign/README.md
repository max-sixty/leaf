# Playground campaign, scratch

Shared files for the playground campaign's agents. This branch never merges, and it is
deleted when the campaign ends.

- `cases/`: requests for `leaf-dev eval run`, each answered by one fresh author.
- `made/`: the pages authors wrote, a folder each (`index.html`, `page/`, `layer.json`).
- `film/film.mjs`: a `leaf-dev probe --journey` module that records a slow press on every
  control and reports what changed and changed back, moved, or was covered.
  `strip.py` draws six moments of each press side by side, and `sum.py` prints findings.
