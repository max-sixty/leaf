# A reply's words lost as it and its comment are taken back

**All three losses were seen with #11927 (`d68ce42c67`) in.** Each was played on `main` at
`12b899ea94`, which holds it. #11940's own failure was on `0c26a8f558`, which doesn't.

| Loss | Play | Time (UTC, 26 Dec) | Commit | #11927 in it |
| --- | --- | --- | --- | --- |
| 1 | `hurried.py`, seed 110090051 | 09:58 | `12b899ea94` | yes |
| 2 | a probe, `ru.py`, seed 3 | 10:12 | `12b899ea94` | yes |
| 3 | the same probe, seed 3012 | 10:33 | `12b899ea94` | yes |

Only loss 3 had its requests recorded: `loss-3-seed-3012.txt`. The recording's own file was
overwritten by a later run, so this is what the terminal kept. The list of draft and event
requests is whole, but the bodies stop at the reply's draft. The last three requests (the
comment's draft at 9.04 s, the undo at 9.23 s) have only the fields in the list. Answers
weren't recorded, nor were requests sent as the page went.

## The cause, from the new recordings

The first `Ctrl+Z`, on the reply, gives no words back when it falls just as the page hears
the server's answer to the comment. In that moment the reply is being sent, and
`nameEvents` (`browser/runtime/state/semantic-application.ts`) has already renamed its
`parent` from the comment's pending id to its logged one, keeping the old name as
`pendingName`. The page's threads still hold the comment under the pending id until the
next reading is in. So `writtenIn` (`browser/runtime/records/undo.ts`) looks for the thread
by the new name, finds none, returns null, and `withdraw` has no words to give back.
The undo itself is sent and lands, so the words are then in no draft and no message.

The second `Ctrl+Z` and the reload aren't needed. `loss-4-main-40a93bbb5a.json` is a loss
on `main` with #11927 in. In the two `not-given-back-*` files the same thing happened, but
the reload came before the undo was sent, so the reply still stands in the log.

`python dev/history_fuzz/shortest.py reply-undone-as-its-comment-lands --window phone`
plays the one undo alone, at seven gaps after the answer.

### The traced loss

`loss-5-undo-trace-d7689c2107.trace.txt` holds every `UNDO-TRACE` line from the comment's
first letter to the reload, and the `.json` beside it the requests and answers. It is the
one loss in 256 tries on `effect/undo-trace`, eight jobs at once. In the first `withdraw`
line, `written` is null: the reply's `parent` is `359bb2ae`, while the thread that holds
the reply is still `pending:7ea0…1bb8e4`. The reply's entry in `unresolved` does carry
that name as `pendingName`, but `drawnAs` leaves it out of the event `writtenIn` reads.
There is no `give back` line for the reply. The second `withdraw` names the reply's box as
`under`, and finds nothing in it.

### Tries

| Commit | Jobs | Tries | Lost | Not given back, but still in the log |
| --- | --- | --- | --- | --- |
| 40a93bbb5a (`main`) | 2, beside 2 on the other commit | 256 | 0 | 4 |
| 40a93bbb5a | 4, beside 4 | 256 | 1 | 0 |
| 337ec4550f (before #11927) | 2, beside 2 | 256 | 0 | 1 |
| 337ec4550f | 4, beside 4 | 264 | 0 | 0 |
| d7689c2107 (`effect/undo-trace`) | 8 | 256 | 1 | 0 |

### The commit

a43e209f36 (#11848) brought it. The one undo in `shortest.py`, at phone width, lost words
in 4 of 5 plays there, 4 of 5 on 337ec4550f, and 0 of 5 on a43e209f36's parent.

## How to replay

- `ru.py`, the probe of losses 2 and 3, beside its helper `probe.py`. It loops for 85 s:
  `HISTORY_FUZZ_COPIES=PATH uv run python recordings/ru.py chromium phone 3012`, where
  `PATH` is the checkout of Leaf to play on, with its `node_modules`. A loss prints
  `RES CAUGHT` or a `RES` line holding `False`.
- `dev/history_fuzz/taken_back.py` plays the same steps, counts the tries and keeps each
  loss's requests and console: `HISTORY_FUZZ_COPIES=PATH uv run python
  dev/history_fuzz/taken_back.py --tries 250 --jobs 8 --losses 1 --sent --out DIR`.
- For checking a mend, the one undo in `shortest.py` (above) is the quickest: on
  337ec4550f it lost words in 4 of 5 plays with `--window phone`, in about 2 minutes.
