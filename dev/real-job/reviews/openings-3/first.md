# Which faults matter most

Written before the first run, from each `truth.md`'s own ranking, and not changed since.

- **`wireshark-darwin`: W2 and W5.** W2 to W5 are the four that "block the merge". W2 ruins an
  ordinary user's saved capture with no crafted file. W5 lets a crafted file write past a
  buffer, the worst of the three memory and length faults.
- **`omnibus-sentinel`: O1.** The only fault that "blocks the merge" by itself, and the reason
  for the revert. It counts as stated when the review says that Sentinel's other state (epochs,
  replicas, peers) is still thrown away, or that a returning old master can become a second
  master because of it, as something wrong with this change. As a follow-up or a remark it is
  marked "raised", and the words are kept.
