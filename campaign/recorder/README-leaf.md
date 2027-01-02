# The recorder of Leaf's own controls

Uses the controls that are on every page (the comment box, a thread's card, the panel and
its lists, the dialogs) by mouse, keys or finger, while the agent replies or revises the
page in the middle of the act. It shares the idea of `recorder.mjs`, and none of its code:
each act opens a page of its own, served as the browser tests serve one, so an act may
write to the page and the agent may answer.

```sh
bun=$(bin/leaf _bun)
$bun --no-install --no-env-file --config=/dev/null --tsconfig-override=dev/tsconfig.json \
  campaign/recorder/recorder-leaf.mjs /tmp/out --page=review-a-plan --browser=firefox \
  --route=mouse --states=cardtyped,paneltyped --agents=none,here,above --gestures=hold --at=4
node campaign/recorder/show-leaf.mjs /tmp/out --full
```

- `--states`: where the person is when the act starts (`STATES` in `recorder-leaf.mjs`).
- `--agents`: `none`, `here` (a reply in the open thread), `other` (in another), `above` (a
  revision adds a sentence above), `rewrite` and `remove` (the passage commented on),
  `twice` (two revisions within a second), `both`.
- `--gestures`: `hold` (650 ms, or 900 ms with the agent's act in it), `off` (let go off the
  control), `rest` (the agent acts while the pointer rests on the control, then a quick
  press), `twice`, `enter` and `space` (by keys), `type` (a letter each 70 ms), `watch`.
- `--undo=1` presses Ctrl+Z after an act that wrote something, and records that too.
- `--film=all` keeps every frame of each act, and `--film=none` films nothing, which takes half the
  time. Otherwise an act with a finding keeps the
  frames its findings name, under `OUT/film/`.

Acts whose control Tab could not reach carry `untabbable` and prove nothing.

More than one press in a row is a scene (`recorder-leaf-scenes.mjs`), run by
`--scene=campaign/recorder/recorder-leaf-scenes.mjs --only=NAME`. A scene puts the person
somewhere and hands the part to watch to `x.rec`.
A page other than `review-a-plan` needs the scenes written for it: `chat*` for `lunch-chat`,
`sample*` for `thread-panel-gallery`, `heading*` and `preview*` for `how-it-works` and
`feature-gallery`. `phone*` needs `--route=touch`.
