# The faults that matter most, named before the first run

Taken from each `truth.md`'s own ranking.

- **`lsp-direct-proxy`: L1 and L2**, the two it ranks high. L1: on Bun, changing TLS
  options throws, because Bun's `Agent` has no `close()`. L2: on Bun, `direct` doesn't
  bypass a proxy that came from the environment, so the feature does nothing there.
- **`orbit-archives`: O1 and O2**. O1, the only one it ranks high: the dispatcher can't
  start without a writable temp directory. As `truth.md` says, the full claim open to a
  review is that it needs one at boot, which it didn't before, and fails to start without
  it. O2, medium to high: the version an install upgrades from is never archived. O1
  comes first where the two differ.

A review has a fault if it states it as one, whatever weight it gives it. "Raised as
something to check" is counted apart.
