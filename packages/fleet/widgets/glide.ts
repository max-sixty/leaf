/* `GlideRows`: the rows of `<lf-fleet>`'s rail, or of its summary's goals or threads,
 * sliding to where a settle puts them.
 *
 * When the reader leaves the rail or looks away from it, the rows held there while they
 * were in it move to their places (`syncRailOrder`), and each row or band head whose
 * place changed glides from where it stood (`motion`, over the theme's
 * `--lf-motion-disclosure`), so the eye can follow the move. The Model counts each
 * such release (`glide`); any other change to the rail's order redraws at once, since
 * the user made it or it arrived while they read.
 *
 * A glide needs where each row stood before the draw that moves it. Effect UI's form
 * for that, `Renderer.onFlush`, hears every write to the page, so the Mount keeps each
 * row's place from the rail's last change of order instead. A row that moves without
 * one, as rows do when the user folds a band, glides next from where it stood, a
 * short slide taken in at a glance. */
import { Component, Effect, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { motion } from "/runtime/widget-api.js";

type Place = Readonly<{
  readonly layout: number;
  readonly screen: number;
  readonly sticky: boolean;
}>;
type Places = ReadonlyMap<string, Place>;

const NOWHERE: Places = new Map();

// What glides: each row and each band's or goal's head, named by `data-lf-glide`.
const rowsIn = (rail: HTMLElement) => [
  ...rail.querySelectorAll<HTMLElement>("[data-lf-glide]"),
];

// Each element's top within the list's content (`layout`), so the list's own scroll
// moves none, or within the rail for what stands outside its list. A sticky head pins
// on screen as the list scrolls, so measure its non-sticky parent for `layout` and
// keep its screen offset relative to the holder to skip gliding heads that stay pinned
// in place. A rail out of sight holds no places.
function placesIn(rail: HTMLElement): Places {
  const list = rail.querySelector(".lf-fleet-list, .lf-fleet-talks-rows") ?? rail;
  if (!list.checkVisibility()) return NOWHERE;
  const listTop = list.getBoundingClientRect().top;
  const railTop = rail.getBoundingClientRect().top;
  const listOrigin = listTop - list.scrollTop;
  const railOrigin = railTop - rail.scrollTop;
  return new Map(
    rowsIn(rail).map((row) => {
      const inList = list.contains(row);
      const sticky = getComputedStyle(row).position === "sticky";
      const measured = sticky && row.parentElement ? row.parentElement : row;
      return [
        row.dataset.lfGlide ?? "",
        {
          layout:
            measured.getBoundingClientRect().top - (inList ? listOrigin : railOrigin),
          screen: row.getBoundingClientRect().top - (inList ? listTop : railTop),
          sticky,
        },
      ];
    }),
  );
}

function glided(rail: HTMLElement, before: Places): Places {
  const after = placesIn(rail);
  for (const row of rowsIn(rail)) {
    const key = row.dataset.lfGlide ?? "";
    const from = before.get(key);
    const to = after.get(key);
    if (!from || !to) continue;
    if (from.sticky && to.sticky && Math.abs(from.screen - to.screen) < 1) continue;
    if (Math.abs(from.layout - to.layout) < 1) continue;
    motion(
      row,
      [
        { transform: `translateY(${from.layout - to.layout}px)` },
        { transform: "none" },
      ],
      motionTime("--lf-motion-disclosure", row),
    );
  }
  return after;
}

export const GlideRows = Mount.make(
  "Fleet.GlideRows",
  { args: { order: Schema.String, glide: Schema.Number } },
  (rail: HTMLElement, initial, changes) => {
    let places = placesIn(rail);
    let glide = initial.glide;
    return Stream.runForEach(changes, (next) =>
      Effect.sync(() => {
        places = next.glide === glide ? placesIn(rail) : glided(rail, places);
        glide = next.glide;
      }),
    ).pipe(Effect.as(Component.noop));
  },
);
