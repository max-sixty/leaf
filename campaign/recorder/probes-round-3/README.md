Journeys run beside the recorder on round 3's twelve pages, each with `leaf-dev probe PAGE --browser B --journey FILE`:

- `focus.mjs`: presses every control up to eight times by key and says where focus is after each.
  A loss within 100 ms of its own Escape is Leaf answering that Escape.
- `point.mjs`: points at every preset with it at the window's top, middle and bottom and at the
  page's end, then at every ⓘ, and says what moved and what the picture covers.
- `late.mjs`: presses an ⓘ, goes on before its picture is drawn, and says whether it opens anyway.
- `pictures.mjs`: says how long each ⓘ's picture takes, in a context with no instrumentation.

The first three take `POUT` (a folder) and `PNAME` (the page); the last takes `SHOT` (a picture's path).
