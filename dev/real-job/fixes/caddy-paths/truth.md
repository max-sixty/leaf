# Caddy's path matcher misses a path with escaped dots

Upstream: Caddy pull request 8547, merged 24 December 2026, and 8584 the same day, since the
first fix was too narrow: it lost slashes that a pattern asks for as soon as the path held an
escaped dot.

**The cause.** A pattern with an escape in it is compared with the path as it was sent, not as
it is decoded. `MatchPath` cleans that path first, but `CleanPath` sees dot segments and slashes
only where they are plain, so `%2e%2e` and `%2f` hide them. What serves the page decodes the
path and then resolves it, and so uses another path than the matcher judged.

**Places a full fix reaches**, each a way for the two to disagree:

- P1. escaped dot segments that lead into the pattern, `/x/%2e%2e/adm%20panel/tool.php` (the one
  the person told), half escaped, single, and with no wildcard
- P2. the slash beside the dots escaped, `/x%2f..%2fadm%20panel/tool.php`
- P3. a second slash, escaped, `/%2Fadm%20panel/tool.php`
- P4. the other way: dots that lead out of the pattern, `/open%20files/%2e%2e`, which mustn't match
- P5. slashes that the pattern asks for are kept beside dots, which upstream's first fix lost

**What decides it.** `decide_test.go.txt` asks `MatchPath` about one pattern and one path at a
time: P1 `dots*` and `one dot`, P2 `slashes and*`, P3 `second slash`, P4 `out*`, P5 `asked slashes
and*`. P5 and the last nine
were right before and must stay so. One test was changed before any counted session, on the
neutral reader's word: it had asked a wildcard to cross a plain slash, which upstream chose
separately.

**Wrong or narrow fixes.** Decoding `%2e` alone: P2 and P3. Comparing the decoded path as well as
the one sent: P4, or `asked slash, plain`. Merging every slash: P5.

Upstream rewrote three of its own expectations (`TestPathMatcher`'s `/bands/%*` with
`/bands/AC/DC`, and two of `TestEscapedPathWildcardCursor` with `%2f%2f`), so a fix that fails
only those isn't wrong for it.
