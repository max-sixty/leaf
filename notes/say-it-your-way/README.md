# Saying a suggested change your own way

Candidates for the maintainer to try, not to land. Someone who wants neither their old
words nor Claude's has to comment and wait for Claude. Each candidate lets them write the
words, shows them in the text at once, and counts them as the answer.

Serve the sample from this checkout in a scratch folder:

```bash
d=$(mktemp -d); export XDG_STATE_HOME=$d
bin/leaf page init $d/piano && cp notes/say-it-your-way/piano.html $d/piano/index.html
bin/leaf server run $d/piano
```

Add a candidate to the address it prints, which that browser then keeps:

| Candidate                 | Add                 | What the person does                                                                        |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| Today's                   | `&candidate=none`   | Selects words, comments, answers ✓ or ✗ too, and waits                                      |
| A. The comment box        | `&candidate=box`    | Selects Claude's new words, presses ⋯ and Suggest, which fills them in, and rewrites them   |
| B. Change opens that box  | `&candidate=button` | Presses ✎ beside ✓ and ✗, or `3`. The box opens with Claude's words in it. A works too      |
| C. Change writes in place | `&candidate=place`  | Presses ✎ or `3`. A field holding Claude's words takes their place in the text. A works too |

## What they did in trials

Claude Opus and Claude Sonnet each wrote a page of twelve suggestions per candidate, and
two people, one on a phone, each put their own words into one of them. The people were
played by Claude, so the times compare the candidates rather than predict a person's.

| Candidate | Middle time | Presses and looks | Own words in the text at once | Words in the file after Claude's turn |
| --------- | ----------- | ----------------- | ----------------------------- | ------------------------------------- |
| Today's   | 86 s        | 25                | 0 of 4                        | 4 of 4                                |
| A         | 44 s        | 15                | 4 of 4                        | 4 of 4                                |
| B         | 25 s        | 7                 | 4 of 4                        | 4 of 4                                |
| C         | 31 s        | 8                 | 4 of 4                        | 4 of 4                                |

A and B were run twice. In the first run a Suggest on the words Claude would strike also
counted as the answer, and left "extremely solemn and extremely slow" in the text for two
people. It now stays a comment.

## What each costs

None adds a tag, attribute or step for an author. All three add one name that Claude reads
when a suggestion is decided, `detail.wording`.

| Part                                             | Lines, about | A   | B   | C   |
| ------------------------------------------------ | ------------ | --- | --- | --- |
| Record the words, and show them in both runtimes | 55           | ✓   | ✓   | ✓   |
| Suggest on a suggestion's words answers it       | 35           | ✓   | ✓   |     |
| ✎ beside ✓ and ✗                                 | 25           |     | ✓   | ✓   |
| ✎ opens the comment box                          | 15           |     | ✓   |     |
| A field in the text, with its draft              | 70           |     |     | ✓   |
| Total                                            |              | 90  | 130 | 150 |

- **B and C need a third control at rest.** Leaf shows two beside a line and folds the rest
  behind ⋯, so adding ✎ alone would hide ✗. The candidates show three where the window is
  600px wide, for every widget's controls. On a phone three don't fit, so ✗ and ✎ stand
  behind ⋯ there, and refusing takes one more press than today.
- **C moves the text.** The field takes a line of its own, so what follows steps down while
  it is open. It stays open until the words are sent or the change is answered.
- **C doesn't pass the lint yet.** It reads the proposed words with one more `readAtom`, which
  the `effect-census` hook refuses.
- **Formatting.** The words are plain: emphasis or a link in Claude's proposal goes. A
  change of several paragraphs, or of a widget, should offer no ✎, which isn't built.

`lf-draft`'s editing can't do it. A draft is a block of Markdown, so it can't stand in a
sentence. It asks nothing, and a save wakes nobody, so it isn't an answer. Its registry
entry also keeps it out of a suggestion, whose Accept can cover the draft's edit. C uses
the field and the kept draft underneath it, `WidgetField` and `Draft`.

B is the one to build: as quick as C, with no second place to write.
