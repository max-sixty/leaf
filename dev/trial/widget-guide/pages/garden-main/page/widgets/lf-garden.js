import {
  Command, Effect, Html, Mount, Schema, UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce, defineWidget, drawRoot, RecordAction, widgetProps, withKeys,
} from "/runtime/effect-widget.js";
import { focusDestination } from "/runtime/widget-api.js";
import { pressAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { hold } from "/runtime/lib/widget-events.js";
import {
  BEDS, bedOf, countWords, firstPlace, landing, metres, notesOf, nudge, packetOf, PACKETS,
  readPlan, resized, sizeOf, sizeWords, whyNot,
} from "/page/garden-model.js";

/** Where the hand is: `grab` is "patch:<id>" or "tray:<packet>"; hx, hy the patch's centre
 *  in px from the stage's corner; bed, cx, cy that centre in a bed's own cm. */
const Hand = Schema.Struct({
  grab: Schema.String, hx: Schema.Number, hy: Schema.Number,
  bed: Schema.NullOr(Schema.String), cx: Schema.Number, cy: Schema.Number,
  tray: Schema.Boolean,
});
const Msg = UiSchema.TaggedEnum({
  Said: { packet: Schema.String, sowing: Schema.String },
  Chose: { grab: Schema.String },
  Moved: { hand: Hand },
  Dropped: { hand: Hand },
  Cancelled: {},
  PutIn: { bed: Schema.String },
  Stepped: { dx: Schema.Number, dy: Schema.Number },
  Counted: { plants: Schema.Number, rows: Schema.Number },
  Turned: {},
  Added: {},
  TookOut: {},
  Settled: {},
});

const FocusOn = Command.make("GardenFocus", { args: { id: Schema.String } }, ({ id }) =>
  Effect.sync(() => {
    nextRender(() => {
      const node = document.getElementById(id);
      if (node) focusDestination(node, "move");
    });
  }),
);

/** Mouse, pen and finger alike: a press that travels 5 px picks the patch up, and one that
 *  doesn't is left to be a click. */
const TrackHand = Mount.makeStream("GardenHand", {}, (stage) =>
  listenEvents((send, signal) => {
    let held = null;
    let scroller = 0;
    const handAt = () => {
      const box = stage.getBoundingClientRect();
      const px = held.x + held.dx;
      const py = held.y + held.dy;
      const beds = [...stage.querySelectorAll("[data-bed]")].map((node) => {
        const r = node.getBoundingClientRect();
        const { w } = bedOf(node.dataset.bed);
        const far = Math.hypot(
          Math.max(0, r.left - px, px - r.right), Math.max(0, r.top - py, py - r.bottom),
        );
        return { bed: node.dataset.bed, far, cx: ((px - r.left) / r.width) * w, cy: ((py - r.top) / r.width) * w };
      });
      const near = beds.sort((a, b) => a.far - b.far)[0];
      const tray = stage.querySelector(".tray").getBoundingClientRect();
      const inTray = held.y >= tray.top && held.y <= tray.bottom && held.x >= tray.left && held.x <= tray.right;
      const over = !inTray && near.far <= 24 ? near : null;
      return {
        grab: held.grab, hx: px - box.left, hy: py - box.top,
        bed: over?.bed ?? null, cx: over?.cx ?? 0, cy: over?.cy ?? 0,
        tray: inTray,
      };
    };
    const finish = () => {
      clearInterval(scroller);
      const { release } = held;
      held = null;
      // Let the move reach Leaf before a waiting revision may replace the patch.
      setTimeout(() => release?.(), 60);
      const swallow = (event) => { event.stopPropagation(); event.preventDefault(); };
      stage.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => stage.removeEventListener("click", swallow, { capture: true }), 0);
    };
    stage.addEventListener("pointerdown", (event) => {
      const node = event.target.closest?.("[data-grab]");
      if (!node || held || event.button !== 0 || !event.isPrimary) return;
      const r = node.getBoundingClientRect();
      const placed = node.dataset.grab.startsWith("patch:");
      held = {
        grab: node.dataset.grab, id: event.pointerId, x: event.clientX, y: event.clientY,
        fromX: event.clientX, fromY: event.clientY, moving: false,
        // A plant from the tray rides above a finger, where it can be seen.
        dx: placed ? r.left + r.width / 2 - event.clientX : 0,
        dy: placed ? r.top + r.height / 2 - event.clientY : event.pointerType === "touch" ? -44 : 0,
      };
    }, { signal });
    document.addEventListener("pointermove", (event) => {
      if (!held || event.pointerId !== held.id) return;
      held.x = event.clientX;
      held.y = event.clientY;
      if (!held.moving) {
        if (Math.hypot(held.x - held.fromX, held.y - held.fromY) < 5) return;
        held.moving = true;
        held.release = hold(stage);
        scroller = setInterval(() => {
          // Only toward a bed or the tray that the window's edge cuts off.
          const { top } = stage.getBoundingClientRect();
          const foot = stage.querySelector(".tray").getBoundingClientRect().bottom;
          const by = held.y < 48 && top < 0 ? -8 : held.y > innerHeight - 48 && foot > innerHeight ? 8 : 0;
          if (!by) return;
          scrollBy({ top: by, behavior: "instant" });
          send(Msg.Moved({ hand: handAt() }));
        }, 16);
      }
      event.preventDefault();
      send(Msg.Moved({ hand: handAt() }));
    }, { signal });
    document.addEventListener("pointerup", (event) => {
      if (!held || event.pointerId !== held.id) return;
      if (!held.moving) {
        // A browser can leave out the click of a tap that comes straight after a drag.
        send(Msg.Chose({ grab: held.grab }));
        held = null;
        return;
      }
      held.x = event.clientX;
      held.y = event.clientY;
      send(Msg.Dropped({ hand: handAt() }));
      finish();
    }, { signal });
    const cancel = () => {
      if (!held) return;
      if (!held.moving) return void (held = null);
      send(Msg.Cancelled());
      finish();
    };
    document.addEventListener("pointercancel", (event) => {
      if (event.pointerId === held?.id) cancel();
    }, { signal });
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !held?.moving) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }, { signal, capture: true });
    stage.addEventListener("focusin", (event) => {
      const node = event.target.closest?.("[data-grab]");
      if (node) send(Msg.Chose({ grab: node.dataset.grab }));
    }, { signal });
    return () => {
      clearInterval(scroller);
      held?.release?.();
    };
  }),
);

const live = (props) => !props.exhibit && Boolean(props.state?.place?.available);

const fresh = (packet, all) => ({
  patch: `${packet}-${1 + Math.max(0, ...all.filter((p) => p.packet === packet).map((p) => Number(p.patch.split("-").at(-1)) || 0))}`,
  packet, bed: null, x: 0, y: 0, plants: packetOf(packet).plants, rows: 1, turned: false,
});
/** The patch that `grab` names: one in a bed, or the one the tray would give. */
const patchOf = (grab, plan) => {
  if (!grab) return null;
  const [from, id] = grab.split(":");
  if (from === "patch") return plan.patches.find(({ patch }) => patch === id) ?? null;
  return plan.waiting.some((packet) => packet.id === id) ? fresh(id, plan.all) : null;
};
const record = ({ patch, packet, bed, x, y, plants, rows, turned }, says) =>
  RecordAction.make({
    verb: "place", detail: { patch, packet, bed, x, y, plants, rows, turned }, says,
  }).pipe(Command.asNoop);
const theBed = (id) => `the ${bedOf(id).name.toLowerCase()}`;
const spot = ({ bed, x, y }) =>
  `in ${theBed(bed)}, ${x || y ? [[x, "west"], [y, "north"]].map(([cm, way]) => (cm ? `${metres(cm)} from the ${way} board` : `against the ${way} board`)).join(", ") : "in the north-west corner"}`;

const Garden = Html.component({
  name: "Garden",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    chosen: Schema.NullOr(Schema.String),
    hand: Schema.NullOr(Hand),
    trouble: Schema.NullOr(Schema.String),
  }),
  message: Msg,
}).make({
  init: () => ({ chosen: null, hand: null, trouble: null }),
  update: {
    Said: ($, { packet, sowing }) => {
      if (!live($.props)) return $.model;
      const { name } = packetOf(packet);
      return $.evolve({ trouble: null, chosen: sowing === "yes" ? $.model.chosen : null }).run(
        RecordAction.make({
          verb: "sow", detail: { packet, sowing },
          says: sowing === "yes" ? `sowing ${name.toLowerCase()}` : `not sowing ${name.toLowerCase()}`,
        }).pipe(Command.asNoop),
      );
    },
    Chose: ($, { grab }) => $.evolve({ chosen: grab, trouble: null }),
    Moved: ($, { hand }) =>
      live($.props) ? $.evolve({ hand, chosen: hand.grab, trouble: null }) : $.model,
    Cancelled: ($) => $.evolve({ hand: null }),
    Dropped: ($, { hand }) => {
      if (!live($.props)) return $.evolve({ hand: null });
      const plan = readPlan($.props.state);
      const patch = patchOf(hand.grab, plan);
      if (!patch) return $.evolve({ hand: null });
      const name = packetOf(patch.packet).name;
      if (hand.tray && patch.bed)
        return $.evolve({ hand: null, chosen: `tray:${patch.packet}` }).run(
          record({ ...patch, bed: null }, `took out the ${name.toLowerCase()}`),
        );
      if (!hand.bed) return $.evolve({ hand: null });
      const at = landing(patch, hand.bed, hand.cx, hand.cy, plan.patches);
      if (!at)
        return $.evolve({
          hand: null,
          trouble: `${whyNot(patch, hand.bed)} ${patch.bed ? "It's back where it was." : "It's back in the tray."}`,
        });
      const next = { hand: null, chosen: `patch:${at.patch}` };
      if (patch.bed === at.bed && patch.x === at.x && patch.y === at.y && patch.turned === at.turned)
        return $.evolve(next);
      return $.evolve(next).run(
        record(at, `put ${name.toLowerCase()} in ${theBed(at.bed)}`),
        Announce.make({ words: `${name}: ${spot(at)}` }),
      );
    },
    PutIn: ($, { bed }) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch || !live($.props)) return $.model;
      const at = firstPlace(patch, bed, plan.patches);
      if (!at) return $.evolve({ trouble: whyNot(patch, bed) });
      return $.evolve({ chosen: `patch:${at.patch}`, trouble: null }).run(
        record(at, `put ${packetOf(at.packet).name.toLowerCase()} in ${theBed(bed)}`),
        Announce.make({ words: `${packetOf(at.packet).name}: ${spot(at)}` }),
      );
    },
    Stepped: ($, { dx, dy }) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch?.bed || !live($.props)) return $.model;
      const at = nudge(patch, dx, dy, plan.patches);
      if (!at) return $.evolve({ trouble: "No free ground further that way." });
      return $.evolve({ trouble: null }).run(
        record(at, `moved the ${packetOf(at.packet).name.toLowerCase()}`),
        Announce.make({ words: spot(at) }),
      );
    },
    Counted: ($, { plants, rows }) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch?.bed || !live($.props)) return $.model;
      const want = { plants: Math.max(1, patch.plants + plants), rows: Math.max(1, patch.rows + rows) };
      if (want.plants === patch.plants && want.rows === patch.rows) return $.model;
      const at = resized(patch, want, plan.patches);
      if (!at) return $.evolve({ trouble: `No free ${sizeWords({ ...patch, ...want })} near there.` });
      return $.evolve({ trouble: null }).run(
        record(at, `made the ${packetOf(at.packet).name.toLowerCase()} ${countWords(at)}`),
      );
    },
    Turned: ($) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch?.bed || !live($.props)) return $.model;
      const at = resized(patch, { turned: !patch.turned }, plan.patches);
      if (!at) return $.evolve({ trouble: "No room to turn it there." });
      return $.evolve({ trouble: null }).run(
        record(at, `turned the ${packetOf(at.packet).name.toLowerCase()}`),
      );
    },
    Added: ($) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch?.bed || !live($.props)) return $.model;
      const next = { ...patch, patch: fresh(patch.packet, plan.all).patch };
      const at = [patch.bed, ...BEDS.map(({ id }) => id)]
        .map((bed) =>
          bed === patch.bed
            ? landing(next, bed, patch.x + sizeOf(patch).w / 2, patch.y + sizeOf(patch).h / 2, plan.patches, 1000)
            : firstPlace(next, bed, plan.patches),
        )
        .find(Boolean);
      if (!at) return $.evolve({ trouble: `No free ${sizeWords(next)} in any bed.` });
      return $.evolve({ chosen: `patch:${at.patch}`, trouble: null }).run(
        record(at, `added a patch of ${packetOf(at.packet).name.toLowerCase()} in ${theBed(at.bed)}`),
        Announce.make({ words: `Another patch: ${spot(at)}` }),
      );
    },
    TookOut: ($) => {
      const plan = readPlan($.props.state);
      const patch = patchOf($.model.chosen, plan);
      if (!patch?.bed || !live($.props)) return $.model;
      const last = plan.patches.filter(({ packet }) => packet === patch.packet).length === 1;
      const left = plan.patches.find((p) => p.packet === patch.packet && p !== patch);
      return $.evolve({ chosen: last ? `tray:${patch.packet}` : `patch:${left.patch}`, trouble: null }).run(
        record({ ...patch, bed: null }, `took out the ${packetOf(patch.packet).name.toLowerCase()}`),
        FocusOn.make({ id: last ? `tray-${patch.packet}` : `patch-${left.patch}` }).pipe(Command.asNoop),
      );
    },
    Settled: ($) => {
      const { plan, undecided, overlaps, settled } = readPlan($.props.state);
      if (!live($.props) || undecided.length || overlaps || settled) return $.model;
      return $.run(
        RecordAction.make({ verb: "settle", detail: plan, says: "settled the plan" }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, { chosen, hand, trouble }) => {
    const plan = readPlan(h.props.state);
    const { sowing, patches, waiting, undecided, notes, overlaps, settled, everSettled } = plan;
    const open = live(h.props);
    const off = open ? undefined : "true";
    const pick = patchOf(chosen, plan);
    const inHand = hand && patchOf(hand.grab, plan);
    const lands = inHand && hand.bed ? landing(inHand, hand.bed, hand.cx, hand.cy, patches) : null;
    const flagged = new Set(notes.filter(({ tone }) => tone === "warn" || tone === "clash").flatMap(({ about }) => about));
    const canSettle = open && !undecided.length && !overlaps && !settled;
    const cm = (n) => `calc(var(--cm) * ${n})`;
    const place = ({ x, y, w, h: tall }) => ({ left: cm(x), top: cm(y), width: cm(w), height: cm(tall) });
    const cell = (patch) => {
      const { gap, row } = packetOf(patch.packet);
      return { "--dx": cm(patch.turned ? row : gap), "--dy": cm(patch.turned ? gap : row), "--dot": cm(Math.min(gap, 40) * 0.24) };
    };
    const face = (patch) => {
      const { name, family } = packetOf(patch.packet);
      const { w, h: tall } = sizeOf(patch);
      return {
        class: `patch ${family}${tall > w * 1.3 ? " tall" : ""}`,
        label: h.span.class("what").children(
          h.span.class("full").children(name),
          h.span.class("short").attr("aria-hidden", "true").children(name.slice(0, 3)),
        ),
      };
    };

    const bed = (keys, { id, name, w, h: tall, fact, fixed }) =>
      h.div.key(`bed:${id}`).class(`bed-box ${id}`).children(
        h.div.class("bed-name").children(
          h.b.children(name), h.span.children(`${metres(w)} × ${metres(tall)}`),
          h.span.class("fact").children(fact),
        ),
        h.div
          .class(`bed ${id}${hand?.bed === id ? (lands ? " takes" : " refuses") : ""}`)
          .attr("id", `bed-${id}`).attr("data-bed", id)
          .attr("role", "group").attr("aria-label", `${name}, ${metres(w)} by ${metres(tall)}. ${fact}.`)
          .style({ width: cm(w), height: cm(tall) })
          .children(
            fixed && h.div.key("fixed").class("patch fixed").attr("id", "rhubarb").style(place(fixed)).children(
              h.span.class("what").children(fixed.name),
            ),
            ...patches.filter((patch) => patch.bed === id).map((patch) => {
              const drawn = face(patch);
              const grab = `patch:${patch.patch}`;
              return keys.scope(h.button.key(patch.patch))
                .attr("type", "button").attr("id", `patch-${patch.patch}`)
                .class(`${drawn.class}${chosen === grab ? " chosen" : ""}${hand?.grab === grab ? " lifted" : ""}${flagged.has(patch.patch) ? " flagged" : ""}${patch.packet === "leek" ? " over" : ""}`)
                .attr("data-grab", grab)
                .attr("aria-pressed", String(chosen === grab))
                .attr("aria-label", `${packetOf(patch.packet).name}, ${countWords(patch)}, ${sizeWords(patch)}, ${spot(patch)}${flagged.has(patch.patch) ? ". See the notes" : ""}`)
                .style({ ...place({ x: patch.x, y: patch.y, ...sizeOf(patch) }), ...cell(patch) })
                .on("click", Msg.Chose({ grab }))
                .children(drawn.label);
            }),
            lands?.bed === id && h.div.key("lands").class("lands").style(place({ x: lands.x, y: lands.y, ...sizeOf(lands) })),
          ),
      );

    const press = (key, words, message, label) =>
      h.button.key(key).attrs(pressAttributes("answer", "act")).attr("aria-disabled", off)
        .attr("aria-label", label).on("click", message).children(words);
    const counter = (word, value, message, step) =>
      h.span.key(word).class("counter").attr("role", "group").attr("aria-label", word).children(
        h.span.children(word),
        press("less", "−", message(-step), `Fewer ${word.toLowerCase()}`),
        h.output.children(String(value)),
        press("more", "+", message(step), `More ${word.toLowerCase()}`),
      );
    const putIn = (current) =>
      h.div.key("put").class("acts").children(
        h.span.children(current ? "Move to" : "Put it in"),
        ...BEDS.filter(({ id }) => id !== current).map(({ id, name }) => press(id, name, Msg.PutIn({ bed: id }))),
      );
    const heading = (patch, words) =>
      h.p.key("head").class("pick-head").children(
        h.b.children(packetOf(patch.packet).name), ` ${words}`,
      );
    const saying = (words) => h.p.key("trouble").class("trouble").children(words);
    const inspector = () => {
      if (inHand) {
        const first = lands && notesOf([...patches.filter(({ patch }) => patch !== lands.patch), lands], {})
          .find(({ about, tone }) => about.includes(lands.patch) && tone !== "good");
        return [
          heading(lands ?? inHand, `${sizeWords(lands ?? inHand)}${lands ? `, ${spot(lands)}` : hand.tray && inHand.bed ? ", back to the tray" : ""}`),
          first ? saying(first.words) : hand.bed && !lands ? saying(whyNot(inHand, hand.bed)) : null,
        ];
      }
      if (!pick)
        return [h.p.key("hint").class("hint").children(
          sowing && plan.plan.sowing.length
            ? "Drag a plant from the tray into a bed. Tap one in a bed to change how many, turn it, or take it out."
            : "Say yes to a packet and its plant turns up in the tray, ready to drag into a bed.",
        )];
      const { gap } = packetOf(pick.packet);
      const step = Math.max(1, Math.round(10 / gap));
      return [
        heading(pick, `${countWords(pick)}, ${sizeWords(pick)}`),
        pick.bed && h.div.key("size").class("acts").children(
          counter("Plants", pick.plants, (n) => Msg.Counted({ plants: n, rows: 0 }), step),
          counter("Rows", pick.rows, (n) => Msg.Counted({ plants: 0, rows: n }), 1),
          press("turn", "Turn", Msg.Turned()),
          press("another", "Add another", Msg.Added()),
          press("out", "Take out", Msg.TookOut()),
        ),
        putIn(pick.bed),
        trouble && saying(trouble),
      ].filter(Boolean);
    };

    const list = (items) => new Intl.ListFormat("en-GB").format(items.map(({ name }) => name.toLowerCase()));
    const standing = settled
      ? "Settled. I'll write the sowing list from this plan. Change anything and you can settle it again."
      : [
          undecided.length > 0 && (undecided.length === PACKETS.length
            ? "Say yes or no to each packet, then settle the plan."
            : `Still to say yes or no: ${list(undecided)}.`),
          overlaps && "Two things are on the same ground: move one first.",
          !undecided.length && waiting.length > 0 && `No place yet: ${list(waiting)}. Settle it like this and I'll list ${waiting.length > 1 ? "them" : "it"} without a bed.`,
          !undecided.length && !waiting.length && !overlaps && (everSettled ? "Changed since you settled it." : "Every packet is answered and everything has its place."),
        ].filter(Boolean).join(" ");

    const packet = ({ id, name, kind, gap, row, when, note, family }) =>
      h.li.key(id).attr("id", `packet-${id}`).class(`packet ${sowing[id] ?? "open"}`).children(
        h.div.class("packet-words").children(
          h.p.class("packet-name").children(
            h.i.class(`swatch ${family}`).attr("aria-hidden", "true"),
            h.b.children(name), ` ${kind}`,
          ),
          h.p.class("packet-facts").children(`${gap} cm${row === gap ? "" : `, rows ${row} cm`} · ${when}`),
          h.p.class("packet-note").children(note),
        ),
        radioGroup(h, {
          key: "say", className: "say", label: `Sowing ${name.toLowerCase()} this year?`,
          items: ["yes", "no"], disabled: !open,
          value: (item) => item, checked: (item) => sowing[id] === item,
          onPick: (item) => Msg.Said({ packet: id, sowing: item }),
          render: (button, item) => button.children(item === "yes" ? "Sow" : "Not this year"),
        }),
      );

    const placed = Boolean(pick?.bed);
    const rows = [
      ...[["left", "ArrowLeft", -1, 0, "west"], ["right", "ArrowRight", 1, 0, "east"], ["up", "ArrowUp", 0, -1, "north"], ["down", "ArrowDown", 0, 1, "south"]]
        .map(([id, key, dx, dy, way]) => ({ id: `garden.${id}`, keys: [key], title: `Move it ${way}`, when: placed, message: Msg.Stepped({ dx, dy }) })),
      { id: "garden.turn", keys: ["t"], title: "Turn it", when: placed, message: Msg.Turned() },
      { id: "garden.out", keys: ["Delete", "Backspace"], title: "Take it out", when: placed, message: Msg.TookOut() },
      {
        id: "garden.settle", title: "The plan is settled", decision: true, commits: true,
        when: canSettle, chosen: settled, message: Msg.Settled(),
      },
    ];

    return drawRoot(h, (root) =>
      root.children(
        withKeys(h, { title: "In the beds", rows: open ? rows : [] }, (keys) => [
          h.section.key("packets").class("packets").attr("id", "garden-packets").attr("aria-label", "Seed packets").children(
            h.h2.children("The packets"),
            h.ul.children(...PACKETS.map(packet)),
          ),
          h.section.key("plan").class("plan").attr("id", "garden-plan").attr("aria-label", "The beds").children(
            h.div.class("stage").onMount(TrackHand({})).children(
              h.div.key("top").class("plan-top").children(
                h.h2.children("The beds"),
                h.span.class("scale").children(h.i.attr("aria-hidden", "true"), "1 m"),
                h.span.class("north").children("↑ north, the shed"),
              ),
              h.div.key("beds").class("beds").children(...BEDS.map((each) => bed(keys, each))),
              h.div.key("side").class("side").children(
              h.div.key("tray").class(`tray${hand?.tray ? " takes" : ""}`).attr("id", "garden-tray").attr("role", "group").attr("aria-label", "Waiting for a place").children(
                h.span.key("name").class("tray-name").children(waiting.length ? "Waiting for a place" : plan.plan.sowing.length ? "Everything you're sowing has a place" : "Nothing to place yet"),
                ...waiting.map(({ id, name, family }) => {
                  const grab = `tray:${id}`;
                  return h.button.key(id).attr("type", "button").attr("id", `tray-${id}`)
                    .class(`chip ${family}${chosen === grab ? " chosen" : ""}${hand?.grab === grab ? " lifted" : ""}`)
                    .attr("data-grab", grab).attr("aria-pressed", String(chosen === grab))
                    .on("click", Msg.Chose({ grab }))
                    .children(h.b.children(name), h.span.children(sizeWords(fresh(id, []))));
                }),
              ),
              h.div.key("pick").class("pick").attr("id", "garden-pick").children(...inspector()),
              h.div.key("settle").class("settle").children(
                h.button.attrs(pressAttributes("commit", "settle-press")).attr("id", "garden-settle")
                  .attr("aria-pressed", String(settled)).attr("aria-disabled", canSettle ? undefined : "true")
                  .attr("aria-describedby", "garden-standing")
                  .on("click", Msg.Settled())
                  .children(settled ? "Settled" : "The plan is settled"),
                h.p.attr("id", "garden-standing").attr("role", "status").children(standing),
              ),
              ),
              inHand && (() => {
                const patch = lands ?? inHand;
                const { w, h: tall } = sizeOf(patch);
                const drawn = face(patch);
                return h.div.key("ghost").class(`${drawn.class} ghost`).attr("aria-hidden", "true")
                  .style({ width: cm(w), height: cm(tall), ...cell(patch), left: `${hand.hx}px`, top: `${hand.hy}px` })
                  .children(drawn.label);
              })(),
            ),
            notes.length > 0 && h.div.key("notes").class("notes").attr("id", "garden-notes").children(
              h.h3.children("From your notes"),
              h.ul.children(...notes.map(({ tone, words }) => h.li.key(words).class(tone).children(words))),
              h.p.class("small").children("I count plants less than 60 cm apart in one bed as neighbours. Your notes give that distance for the fennel only."),
            ),
          ),
        ]),
      ),
    );
  },
});

export default defineWidget("lf-garden", Garden, {
  answered: (state) => readPlan(state).settled,
  answerWords: (_value, _source, state) => {
    const { plan } = readPlan(state);
    return `Settled: sowing ${plan.sowing.length} of ${PACKETS.length} packets`;
  },
});
