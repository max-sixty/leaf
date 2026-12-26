# Do Leaf's pages say more that's false than plain ones?

Today's 64 pages, checked by the rules in [CLAIMS.md](CLAIMS.md): two checkers a page, by code, and a third for every claim either called false. No gap: 17 of 32 Leaf pages and 20 of 32 plain ones say something false.

- `results/today.json`: every page's counts and each confirmed false claim, with the working that settled it
- `results/leaf-words.json`: what Leaf itself says on the 32 pages, at rest and after an answer or a comment
- `results/settings.json`: which requests' pages work something out from a control
- `kit/count.py today list` prints the tables, with what chance alone would give, and the claims
- `sample/`: sixteen pages for a second reader
