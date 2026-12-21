Use `lf-motion` for several previews compared at the same instant: recorded videos,
authored animations, or both.

Put the previews in its body and give each a caption;
choose layout and frame
size for what the reader needs to compare. The shared toolbar stays visible while
the previews scroll beneath it.

The reader can play or pause with one icon button. Play at the end starts again from
the beginning; to restart mid-study, seek to the beginning and play. Use these controls
rather than adding transport buttons or a second clock. Playback starts paused.

For recordings, put `<video>` elements inside the body, with dimensions or an aspect
ratio so loading media keeps the page still. The study plays them muted and inline,
without their own controls, autoplay or loop. The transport plays all the videos at
their native rate, changes their speed together, and aligns them when paused or
sought. Use recordings with a shared starting point and duration; the
timeline follows the furthest recording's native playback time. The browser decodes
each video independently, so use frame drawings for comparisons requiring exactly
the same computed frame. Use `lf-trace` when the reader needs captured checkpoints
and their inspection tools.

Size the evidence for the movement the reader is judging: its full path, reversal
and settling must stay visible together at the narrowest view. Use the available
width before nesting recordings in padded frames. When a recording needs a closer
view, keep that view on the shared timeline and preserve the moving subject
throughout the sequence; a native-size scrolling crop can hide the very motion
being compared. Inspect playback at the delivered sizes, judging the details the
decision depends on rather than whether every incidental word in a recording is
readable.

For illustrations, author a small declared widget inside `<lf-motion>` with an explicit
`duration` attribute (omitting `duration` infers the longest `<video>`'s duration on
`loadedmetadata` for recordings). That widget imports `MotionClock` from
`/widgets/lf-motion.js`, declares `reads: { clock: { provider: MotionClock, optional:
true, report: () => ({ ready: true }) } }` so the transport enables Play once mounted,
and renders its frame declaratively from `clock.time` (0 through `duration`), so seeking
backward works too. Include any lead-in or final hold in the duration and subtract the
lead-in when computing progress. No timer or control handlers belong in that widget.
Label illustrative studies as illustrations and say where their timing came from.

In a playground, put `lf-motion` in the playground's preview around the baseline and the
candidate previews, each holding its radio. The playback controls inspect the
candidates; the playground's radios select what to build. Playback time and speed are
tab-local exploration, never configuration submitted to the agent or decisions in the
page log.
