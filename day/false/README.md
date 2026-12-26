# Do Leaf's pages say more that's false than plain ones?

Today's 64 pages, checked by the rules in [CLAIMS.md](CLAIMS.md): two checkers a page, by code, and a third for every claim either called false. No gap: 17 of 32 Leaf pages and 20 of 32 plain ones say something false.

- `results/today.json`: every page's counts and each confirmed false claim, with the working that settled it
- `results/today.md`: the tables, with chance, and each false claim, after the second reader's corrections (`count.py today before` leaves them out)
- `results/second-reading.json`: the sixteen sample pages claim by claim: who found it, whether it holds, and why
- `results/leaf-words.json`: what Leaf itself says on the 32 pages, at rest and after an answer or a comment
- `results/settings.json`: which requests' pages work something out from a control
- `kit/count.py today list` prints the tables, with what chance alone would give, and the claims
- `sample/`: sixteen pages for a second reader

On the two plain `cabin-split` pages the sweep's tool reopened a row it had just closed, so `sample/PDWP/after-each-control.txt` wrongly says that pressing five of the names changes nothing. No claim counted here rests on it.
