/* Compiled from recording.ts by build/typescript.mjs; edit that file. */ /* What a Playwright recording holds, as its player reads it: the points a playhead can
 * stand on, the image and saved elements each shows, the moments its author bookmarked
 * and the marks its timeline draws. Every time here counts from its stream's start.
 *
 * A checkpoint stands at its image's capture time, since the image finishes after the
 * DOM snapshot it begins with, or at the snapshot's where it has none. A point with no
 * image of its own shows its page's latest, or the first where none came before it.
 * Playwright records no time for the input itself: the Action checkpoint is taken just
 * before it is sent. */
import { seconds } from "/runtime/lib/time-axis.js";









export const PHASES = {
  before: "Before",
  action: "Action",
  after: "After",
  start: "Start",
  end: "Completion",
};






/** A call: `time` is when its input is known to be sent. */
















/** What a comment or a bookmark names, and the point that shows it. */






























const INPUT_NAMES                                   = {
  dblclick: "Double-click",
  selectOption: "Select",
  setInputFiles: "Choose files",
  keyboardType: "Type",
  keyboardInsertText: "Insert text",
  mouseWheel: "Wheel",
  mouseMove: "Mouse move",
  mouseDown: "Mouse down",
  mouseUp: "Mouse up",
  mouseClick: "Click",
  dragTo: "Drag",
};
export const inputName = ({ method, input }                ) => {
  if (input?.key)
    return method === "keyboardDown"
      ? `Key down ${input.key}`
      : method === "keyboardUp"
        ? `Key up ${input.key}`
        : `Press ${input.key}`;
  return INPUT_NAMES[method] ?? method.charAt(0).toUpperCase() + method.slice(1);
};
const inputWord = (call      ) =>
  !call.input?.key
    ? inputName(call)
    : call.input.key +
      (call.method === "keyboardDown" ? "↓" : call.method === "keyboardUp" ? "↑" : "");
export const nodeName = (node                            ) =>
  [node.role, node.name || node.text].filter(Boolean).join(" · ") ||
  "Unnamed saved element";
export const clock = (time        ) => seconds(time, 3);

/** How many of `items`, in time order, stand at or before `time`, or strictly before. */
export function countTo(
  items                                      ,
  time        ,
  strictly = false,
) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const at = items[middle] .time;
    if (strictly ? at < time : at <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

const phasesOf = (action                )          => {
  const saved = (["before", "action", "after"]         ).filter(
    (phase) => action.phases[phase],
  );
  return saved.length ? saved : action.endTime === null ? ["start"] : ["start", "end"];
};
const byTime = (a                  , b                  ) => a.time - b.time;
const grouped =    (items              , keysOf                                ) => {
  const groups = new Map             ();
  for (const item of items)
    for (const key of keysOf(item)) {
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
  return groups;
};

function index(trace           , children                       ) {
  const prefix = `trace-${trace.archive.sha256}-`;
  const idOf = (kind        , value        ) =>
    `${prefix}${kind}-${value.startsWith(prefix) ? value.slice(prefix.length) : value}`;

  const starts = new Map(
    trace.streams.map(({ id, monotonicTime }) => [id, monotonicTime ?? Infinity]),
  );
  const begins = (stream        , at        ) => {
    const start = starts.get(stream);
    if (start === undefined)
      throw new Error(`The recording has no stream ${stream}`);
    starts.set(stream, Math.min(start, at));
  };
  for (const action of trace.actions) begins(action.stream, action.startTime);
  for (const image of trace.images) begins(image.stream, image.timestamp);
  const since = (stream        , at        ) => at - (starts.get(stream) ?? 0);

  const several = trace.streams.length > 1;
  const streamOf = new Map(trace.pages.map((page) => [page.id, page.stream]));
  const pageNames = new Map(
    trace.pages.map((page, at) => {
      const stream = trace.streams.findIndex(({ id }) => id === page.stream);
      return [page.id, `Page ${at + 1}${several ? ` · Stream ${stream + 1}` : ""}`];
    }),
  );
  const choices = trace.streams.flatMap((stream, at)                     => {
    const pages = trace.pages.filter((page) => page.stream === stream.id);
    const name = several
      ? `Stream ${at + 1}`
      : pages.length > 1
        ? "All pages"
        : "Recording";
    return [
      [stream.id, name],
      ...(pages.length > 1
        ? pages.map(({ id })                   => [id, pageNames.get(id) ?? id])
        : []),
    ];
  });
  const scopeIds = new Set(choices.map(([id]) => id));

  const pictures = new Map(
    trace.images.map((image)                    => {
      const time = since(image.stream, image.timestamp);
      const kind =
        image.kind === "frame"
          ? "Captured frame"
          : `${PHASES[image.phase]} checkpoint`;
      const label = `${pageNames.get(image.pageId)} · ${kind} · ${clock(time)}`;
      return [
        image.id,
        { ...image, datum: idOf("image", image.id), time, label },
      ];
    }),
  );
  const picturesOf = grouped([...pictures.values()].toSorted(byTime), (picture) => [
    picture.pageId,
    picture.stream,
  ]);

  const targets = new Map                ();
  const calls = trace.actions.map((action)       => {
    const { stream, startTime, endTime } = action;
    const sent = action.phases.action?.timestamp ?? endTime ?? startTime;
    return {
      ...action,
      datum: idOf("action", action.id),
      start: since(stream, startTime),
      finish: since(stream, endTime ?? startTime),
      time: since(stream, sent),
    };
  });
  const pointsOf = new Map                 ();
  for (const call of calls) {
    const { stream } = call;
    const points = phasesOf(call).map((phase)        => {
      const saved =
        phase === "start" || phase === "end" ? undefined : call.phases[phase];
      const picture = saved?.imageId ? pictures.get(saved.imageId) : null;
      if (picture === undefined)
        throw new Error(`The recording has no image ${saved?.imageId}`);
      const at = saved
        ? since(stream, saved.timestamp)
        : phase === "end"
          ? call.finish
          : call.start;
      return {
        id: idOf("phase", `${call.id}-${phase}`),
        stream,
        pageId: saved?.pageId ?? call.pageId,
        time: picture?.time ?? at,
        picture,
        call,
        phase,
        tree: saved?.tree ?? null,
      };
    });
    pointsOf.set(call.id, points);
    targets.set(call.datum, { label: call.title, point: points[0]  });
    for (const point of points) {
      const label = `${call.title} · ${PHASES[point.phase ]}`;
      targets.set(point.id, { label, point });
      if (point.picture)
        targets.set(point.picture.datum, {
          label: point.picture.label,
          point,
          picture: point.picture.id,
        });
      for (const node of point.tree?.nodes ?? [])
        targets.set(nodeDatum(point, node.path), {
          label: `${label} · ${nodeName(node)} · path ${node.path}`,
          point,
          node: true,
        });
    }
  }
  const checkpoints = [...pointsOf.values()].flat();
  const frames = [...pictures.values()]
    .filter(({ kind }) => kind === "frame")
    .map((picture)        => {
      const { stream, pageId, time } = picture;
      const none = { call: null, phase: null, tree: null };
      return { id: picture.datum, stream, pageId, time, picture, ...none };
    });
  for (const point of frames)
    targets.set(point.id, {
      label: point.picture .label,
      point,
      picture: point.picture .id,
    });
  const points = [...checkpoints, ...frames].toSorted(byTime);
  const treesOf = grouped(
    points.filter(({ tree }) => tree),
    ({ pageId }) => (pageId ? [pageId] : []),
  );

  const moments = bookmarksOf(children)
    .map((bookmark) => {
      const target = bookmark.target ?? groupTarget(bookmark);
      const point = (target && targets.get(target)?.point) || null;
      return { ...bookmark, target, point };
    })
    .toSorted((a, b) => rank(a.point) - rank(b.point) || timed(a.point) - timed(b.point))
    .map((moment, at)         => ({ ...moment, number: at + 1 }));
  function rank(point              ) {
    return point
      ? trace.streams.findIndex(({ id }) => id === point.stream)
      : trace.streams.length;
  }
  function timed(point              ) {
    return point?.time ?? 0;
  }
  /* A group's evidence is its last call that succeeded, at the phase asked for. */
  function groupTarget({ group, phase }          ) {
    const members = calls.filter(({ groups }) => group && groups?.includes(group));
    const real = members.filter(({ method }) => method !== "tracingGroup");
    const pool = real.length ? real : members;
    const passed = pool.filter(({ error }) => error === null);
    const found = (passed.length ? passed : pool).map(({ id }) => pointsOf.get(id) );
    const wanted = found
      .findLast((own) => own.some((point) => point.phase === (phase ?? "after")))
      ?.find((point) => point.phase === (phase ?? "after"));
    return wanted?.id ?? (phase ? null : (found.at(-1)?.at(-1)?.id ?? null));
  }

  const within = (scope               , stream        , pageId               ) =>
    streamOf.has(scope ?? "") ? pageId === scope : stream === scope;
  const scopes = new Map                      ();
  function scopeOf(id               )        {
    const held = scopes.get(id);
    if (held) return held;
    const has = ({ stream, pageId }                                           ) =>
      within(id, stream, pageId);
    const own = points.filter(has);
    const ownCalls = calls
      .filter((call) => has(call) || pointsOf.get(call.id)?.some(has))
      .toSorted((a, b) => a.start - b.start);
    const inputs = ownCalls.filter(({ input }) => input);
    const ownMoments = moments.filter(({ point }) => point && has(point));
    const shown = picturesOf.get(id ?? "") ?? [];
    const stops = new Set([
      ...inputs.map((call) => {
        const found = pointsOf.get(call.id) ;
        return found.find(({ phase }) => phase === "action") ?? found[0];
      }),
      ...ownMoments.map(({ point }) => point),
    ]);
    const stream = trace.streams.find(
      (one) => one.id === (streamOf.get(id ?? "") ?? id),
    );
    const scope        = {
      points: own,
      positions: new Map(own.map((point, at) => [point.id, at])),
      inputs: inputs.toSorted(byTime),
      moments: ownMoments,
      stops: own.filter((point) => stops.has(point)),
      slow: [
        ...inputs.map(({ start, finish }) => [start - 200, finish + 450]         ),
        ...ownMoments.map(({ point }) => {
          const { call, time } = point ;
          return [call?.start ?? time - 400, time + 300]         ;
        }),
      ],
      size: shown.length
        ? {
            width: Math.max(...shown.map(({ width }) => width)),
            height: Math.max(...shown.map(({ height }) => height)),
          }
        : null,
      fromStart: !stream || stream.monotonicTime === starts.get(stream.id),
      marks: {
        duration: Math.max(
          1,
          ...ownCalls.map(({ finish }) => finish),
          ...own.map(({ time }) => time),
          shown.at(-1)?.time ?? 0,
        ),
        moments: ownMoments.map(({ index, number, label, point }) => ({
          id: String(index),
          label: String(number),
          start: point .time,
          name: label ?? `Moment ${number}`,
          detail: [`Moment ${number} · ${clock(point .time)}`],
        })),
        input: inputs.map((call) => ({
          ...callMark(call, inputWord(call), inputName(call)),
          sent: call.phases.action ? call.time : null,
        })),
        calls: ownCalls
          .filter(({ input }) => !input)
          .map((call) => ({
            ...callMark(call, call.method, call.title),
            failed: !!call.error,
          })),
        captures: own.map(({ id, time, picture }) => ({
          id,
          start: time,
          image: !!picture,
        })),
      },
    };
    scopes.set(id, scope);
    return scope;
  }

  return {
    archive: trace.archive.sha256,
    viewerUrl: trace.viewerUrl,
    streams: trace.streams.length,
    choices,
    pictures,
    targets,
    moments,
    within,
    scopeOf,
    /** The scope that shows `point` alone. */
    home: ({ stream, pageId }       ) =>
      pageId && scopeIds.has(pageId) ? pageId : stream,
    pageName: (id        ) =>
      several || trace.pages.length > 1 ? (pageNames.get(id) ?? "") : "",
    treeTime: ({ stream, tree }       ) => since(stream, tree?.timestamp ?? 0),
    /** The image a point shows, and the checkpoint whose saved elements it does. */
    evidence(point              ) {
      if (!point) return { picture: null, saved: null };
      const near = picturesOf.get(point.pageId ?? point.stream) ?? [];
      const trees = treesOf.get(point.pageId ?? "") ?? [];
      return {
        picture:
          point.picture ?? near[countTo(near, point.time) - 1] ?? near[0] ?? null,
        saved: point.tree ? point : (trees[countTo(trees, point.time) - 1] ?? null),
      };
    },
  };
}


const callMark = (call      , label        , name        ) => ({
  id: call.id,
  label,
  start: call.start,
  end: call.finish,
  name,
  detail: [
    call.endTime === null
      ? `${clock(call.start)}, unfinished`
      : `${clock(call.start)}–${clock(call.finish)}`,
    ...(call.input && call.phases.action
      ? [`Action checkpoint ${clock(call.time)}, just before it is sent`]
      : []),
    ...(call.error ? [call.error] : []),
  ],
});
export const nodeDatum = (point       , path        ) =>
  `${point.id}-node-${[...new globalThis.TextEncoder().encode(path)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;









const bookmarksOf = (children                       ) =>
  children
    .filter((child) => typeof child !== "string")
    .filter(({ tag }) => tag === "lf-trace-bookmark")
    .map(({ attrs }, at)           => {
      const { target = null, group = null, phase = null, label = null } = attrs;
      if (!target && !group)
        throw new Error("A recording bookmark needs its target or group");
      const paired =
        group && phase && phase !== "after" ? `${group}:${phase}` : group;
      const key = attrs.key ?? (target ? null : paired);
      return { index: at, target, group, phase, label, key };
    });

const readings = new WeakMap                                                    ();
/** A recording as read with the bookmarks among `children`, once for each delivery. */
export function readingOf(trace           , children                       ) {
  let held = readings.get(trace);
  if (!held) readings.set(trace, (held = new WeakMap()));
  let reading = held.get(children);
  if (!reading) held.set(children, (reading = index(trace, children)));
  return reading;
}
