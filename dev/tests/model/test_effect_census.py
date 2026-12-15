"""The census of the runtime's old architecture refuses growth in an enforced class past
the base revision's runtime, reports growth in a reviewed one, and records a retired or
moved entry only once rewritten."""

import subprocess

from click.testing import CliRunner

from leaf_dev.commands import effect_census

OWNER = """\
import { Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom as current } from "../base/state-atom.js";
export function createOwner(atom) {
  documentRuntime.registry.subscribe(atom, () => current(atom));
}
export const Follow = Mount.make("Follow", {}, () =>
  documentRuntime.registry.subscribe(1, () => {}),
);
const shared = (atom) => documentRuntime.registry.subscribe(atom, () => {});
export const Shared = Mount.make("Shared", {}, () => shared(1));
const cache = new Map();
export const cached = (key) => cache.get(key);
export const changed = (input) => input.dispatchEvent(new Event("change"));
"""
MORE = (
    "export function pumpMore(atom) {\n"
    "  documentRuntime.registry.subscribe(atom, () => {});\n}\n"
)
LISTENERS = """\
const heard = new Set<() => void>();
export const hear = (listener: () => void) => {
  heard.add(listener);
  return () => heard.delete(listener);
};
export const tell = () => heard.forEach((listener) => listener());
"""
BRIDGE = """\
import { getService as resolveService } from "./base/document-context.js";
export function bridgedRead(Svc) {
  return resolveService(Svc);
}
"""


def run(option):
    return CliRunner().invoke(effect_census.effect_census, [option])


def runtime(root, monkeypatch):
    """A runtime of one module, committed as the base the census compares with."""
    monkeypatch.setattr(effect_census, "ROOT", root)
    monkeypatch.delenv("EFFECT_CENSUS_BASE", raising=False)
    module = root / "browser/runtime/owner.ts"
    module.parent.mkdir(parents=True)
    (root / "notes").mkdir()
    module.write_text(OWNER)
    for arguments in (
        ("init", "-q"),
        ("add", "."),
        ("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"),
    ):
        subprocess.run(["git", "-C", root, *arguments], check=True, capture_output=True)
    return module


def test_the_census_refuses_additions_and_records_retirements(tmp_path, monkeypatch):
    module = runtime(tmp_path, monkeypatch)
    assert run("--write").exit_code == 0
    # A subscription inside a Mount's call has the Mount's lifetime, so it isn't one,
    # while a helper outside it is; a read under an import's alias is one, and a Map's
    # `get` and a platform event aren't.
    inventory = tmp_path / effect_census.INVENTORY
    assert inventory.read_text().splitlines()[1:] == [
        "atom-pump\tbrowser/runtime/owner.ts\tcreateOwner\t1",
        "atom-pump\tbrowser/runtime/owner.ts\tshared\t1",
        "atom-read\tbrowser/runtime/owner.ts\tcreateOwner\t1",
    ]
    assert run("--check").exit_code == 0

    # Growth past the base's runtime is refused, even once the census records it.
    module.write_text(OWNER + MORE)
    for option in ("--check", "--write"):
        added = run(option)
        assert added.exit_code == 1
        assert "browser/runtime/owner.ts\tpumpMore\t+1" in added.output
    inventory.write_text(effect_census.render(effect_census.census(tmp_path)))
    assert "pumpMore\t+1" in run("--check").output

    # Renaming the owner moves its entry, which the rewritten census records.
    module.write_text(OWNER.replace("createOwner", "makeOwner"))
    moved = run("--check")
    assert moved.exit_code == 1
    assert "effect-census --write" in moved.output
    assert run("--write").exit_code == 0
    assert run("--check").exit_code == 0

    # A reviewed class's growth is reported, not refused.
    module.write_text(OWNER.replace("createOwner", "makeOwner") + LISTENERS + BRIDGE)
    heard = run("--write")
    assert heard.exit_code == 0
    assert "Check by review" in heard.output
    assert "browser/runtime/owner.ts\theard\t+1" in heard.output
    assert "browser/runtime/owner.ts\tbridgedRead\t+1" in heard.output


# The entry, outside `browser/runtime/`, and modules of the running app.
ENTRY = """\
import { readAtom } from "./runtime/base/state-atom.js";
import { focused } from "./runtime/dom/focus.js";
export const boot = () => focused(readAtom);
"""
STATE_ATOM = """\
import { documentRuntime } from "./effect-runtime.js";
export const readAtom = (atom) => documentRuntime.registry.get(atom);
export const parse = (readAtom = JSON.parse) => readAtom("1");
"""
READER = """\
import { Layer, Mount, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntime } from "./base/effect-runtime.js";
import { readAtom } from "./base/state-atom.js";
import {
  captureDocumentEntry,
  documentContextFor,
  openDocumentLayer,
} from "./base/document-context.js";
export const placed = (node) => place(readAtom, node);
export const shown = (get = readAtom) => get(1);
export const Placed = Mount.make("Placed", {}, (node) => place(readAtom, node));
export const parsed = (readAtom = JSON.parse) => readAtom("1");
type Read = typeof readAtom;
export const handed = (registry = documentRuntime.registry) => watch(registry.subscribe);
export const fromMap = (registry: Map<string, number>) => registry.get("x");
export const shadowed = (documentRuntime) => documentRuntime.registry.get("x");
export const opened = () => documentRuntime.registry.set(openAtom, true);
let service;
export const Provided = Layer.effect(
  Tag,
  Effect.sync(() => {
    service = {};
    documentRuntime.registry.set(openAtom, false);
  }),
);
export const contextOf = () => documentContextFor(document);
export const entryOf = () => captureDocumentEntry(document);
export const openedLayer = (layer, scope, memo) =>
  openDocumentLayer(document, layer, scope, memo);
let openings = 0;
export const counted = () => ++openings;
export const chosen = createStateAtom(null);
const WORDS = { up: "above" };
const lastRead = { text: "" };
export const remember = (text) => Object.assign(lastRead, { text, said: WORDS.up });
const Opening = UiAtom.share(openingAtom, { name: "Opening" });
export const closed = ($) => $.run(Opening.set(null));
export class Held {
  #shown = null;
  #watched = new Set();
  #record = { current: 0 };
  #clicked = false;
  #seeded = false;
  constructor(node) {
    this.node = node;
    node.addEventListener("click", () => (this.#clicked = true));
    node.addEventListener("focus", function () {
      this.hidden = true;
    });
    [node].forEach(() => (this.#seeded = true));
  }
  show(reading) {
    this.#shown = reading;
    this.#record.current++;
  }
  add(node) {
    this.#watched.add(node);
  }
  watch(node) {
    this.add(node);
  }
  forget() {
    delete this.cached;
  }
  counter() {
    return class {
      #count = 0;
      bump() {
        this.#count++;
      }
    };
  }
}
export const editorOver = (Base) =>
  class extends Base {
    #focusing = false;
    focus() {
      this.#focusing = true;
    }
  };
export const make = () => {
  let drawn = null;
  return (next) => (drawn = next);
};
"""
# A classic script: its body runs inside a function it calls at once.
BOOT = """\
(function start() {
  let failed = false;
  const fault = () => {
    failed = true;
    window.dispatchEvent(new CustomEvent("lf-fault"));
  };
  const readers = new Set();
  readers.add(fault);
  const stored = () => document.dispatchEvent(new CustomEvent("lf-saved"));
  if (document.documentElement.hasAttribute("data-sample")) {
    const queued = [];
    queued.push(stored);
  }
  const later = () => {
    let local = 0;
    return () => local++;
  };
})();
"""


ASKS = """\
import { Atom, Html, Mount } from "/vendor/effect-ui.js";
import { documentRuntime } from "./base/effect-runtime.js";
let next = 0;
const asked = Atom.make(null);
export const askKey = (to) =>
  asked.set({ count: (asked.peek()?.count ?? 0) + 1, to });
export const open = () =>
  documentRuntime.registry.update(opening, (was) => ({ key: (was?.key ?? 0) + 1 }));
const Land = Mount.make("Land", {}, () => null);
const revealing = (model, card) => ({
  reveal: { card, ask: model.asks + 1 },
  asks: model.asks + 1,
});
export const outset = ({ rect }) => ({
  box: { left: rect.left - 1, right: rect.right + 1 },
});
export const Walk = Html.component({ name: "Walk" }).make({
  init: () => ({ id: ++next, steps: 0 }),
  update: {
    Stepped: ($, { key }) =>
      $.evolve({ walk: { key, step: ($.model.walk?.step ?? 0) + 1 } }),
    Asked: ($, { command }) =>
      $.evolve({ asked: (was) => ({ command, n: (was?.n ?? 0) + 1 }) }),
    Landed: ($, { key }) => {
      const id = $.model.steps + 1;
      return $.evolve({ landed: { id, key }, steps: id });
    },
    Revealed: ($, { card }) => $.evolve(revealing($.model, card)),
    Returned: ($) => $.evolve({ returned: $.model.steps + 1 }),
    Moved: ($) => $.evolve({ steps: $.model.steps + 1 }),
  },
  view: (h, model) => {
    const { asked } = model;
    const show = { reveal: model.reveal };
    return h.div
      .onMount(Land({ walk: model.walk, landed: $.model.landed, show }))
      .children(
        Child(h, { props: { asked, returned: model.returned } }),
        h.span.children(String(model.steps + 1)),
      );
  },
});
"""


def test_the_census_reads_the_running_app_where_it_holds_state(tmp_path, monkeypatch):
    for module, source in {
        "browser/leaf.ts": ENTRY,
        "browser/runtime/base/state-atom.ts": STATE_ATOM,
        "browser/runtime/reader.ts": READER,
        "browser/runtime/boot.ts": BOOT,
        "browser/runtime/asks.ts": ASKS,
    }.items():
        (tmp_path / module).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / module).write_text(source)
    monkeypatch.setattr(
        effect_census,
        "KEPT",
        frozenset(
            {"browser/runtime/boot.ts\tfailed", "browser/runtime/boot.ts\tfault"}
        ),
    )
    # The entry is scanned. `readAtom` handed to a helper, as an argument or a
    # parameter's default, is a read, though not inside a Mount, as a type, where it is
    # declared, or where a parameter takes its name; the registry and the document
    # runtime are known by their bindings, so a parameter of the same name reads nothing.
    # A lookup into the document context is a bridge, where opening its Layer isn't.
    # Module state counts whatever changes it, a Layer or `Object.assign` too, and a
    # state cell though only another module sets it, but not a constant, Effect UI's
    # shared state or a function's own `let`. A class counts each
    # field its methods or the handlers its constructor makes change, nested, deleted or
    # through a mutating method, wherever the class is declared, and a class nested in
    # it counts its own. A classic script's body and the blocks in it are its top level,
    # and `KEPT` names declarations there. A value raised by one is a counter where the
    # field it is written into, or the field whose object holds it, reaches a Mount's
    # args or a child's props, read off the Model or bound from it, directly or through
    # a const: in place, through an updater, bound to a name first or in a helper the
    # update calls. A field the view only draws, a shared atom's count, an opening's
    # key, an instance's number and a box moved by a pixel each way are none.
    reader = "browser/runtime/reader.ts"
    boot = "browser/runtime/boot.ts"
    assert effect_census.census(tmp_path) == {
        ("atom-read", "browser/leaf.ts", "boot"): 1,
        ("atom-read", "browser/runtime/base/state-atom.ts", "readAtom"): 1,
        ("atom-read", reader, "placed"): 1,
        ("atom-read", reader, "shown"): 1,
        ("atom-pump", reader, "handed"): 1,
        ("atom-write", reader, "opened"): 1,
        ("service-bridge", reader, "contextOf"): 1,
        ("service-bridge", reader, "entryOf"): 1,
        ("module-state", reader, "service"): 1,
        ("module-state", reader, "openings"): 1,
        ("module-state", reader, "chosen"): 1,
        ("module-state", reader, "lastRead"): 1,
        ("module-state", reader, "Held"): 6,
        ("module-state", reader, "editorOver"): 1,
        ("bus", boot, "stored"): 1,
        ("module-state", boot, "readers"): 1,
        ("module-state", boot, "<module>"): 1,
        ("module-state", "browser/runtime/asks.ts", "asked"): 1,
        ("atom-write", "browser/runtime/asks.ts", "open"): 1,
        ("module-state", "browser/runtime/asks.ts", "next"): 1,
        ("counter", "browser/runtime/asks.ts", "Walk"): 4,
        ("counter", "browser/runtime/asks.ts", "revealing"): 1,
    }


WIDGET = """\
import { Html, Mount, Stream } from "/vendor/effect-ui.js";
import { declare } from "/runtime/effect-widget.js";
let made = 0;
const rows = new Map();
const names = new Set(["row"]);
const remember = (id) => rows.set(id, names.size);
const drawn = [];
const fragment = () => location.hash;
const reset = { keys: [] };
class Light {
  #on = false;
  constructor(node) {
    this.node = node;
  }
  toggle() {
    this.#on = !this.#on;
  }
}
const Dimmer = class {
  #level = 0;
  dim() {
    this.#level--;
  }
};
export const placed = (location) => location.x;
export const Follow = Mount.makeStream("Follow", {}, (node, _args, changes) => {
  let seen = 0;
  const count = () => {
    let step = 0;
    step += 1;
    return step;
  };
  node.addEventListener("click", () => (seen += count()));
  node.setAttribute("aria-label", "Rows");
  declare(node, { lfParts: { read: () => [] } });
  node.lfReads = () => null;
  node.dataset.lfMark = "";
  drawn.push(node);
  const light = new Light(node);
  node.addEventListener("keydown", () => light.toggle());
  const dimmer = new Dimmer();
  node.addEventListener("keyup", () => dimmer.dim());
  return Stream.empty;
});
export const Rows = Html.component({ name: "Rows" }).make({
  init: () => ({ id: ++made, at: fragment() }),
  update: { Pressed: ($) => $.run(() => document.title) },
  view: (h, model) => {
    const rows = new Map();
    rows.set(model.id, 0);
    remember(model.id);
    return h.div
      .prop("lfReads", () => null)
      .children(document.title, String(Array.append([], 1).length));
  },
});
export const labelOf = (node) => node.closest("[role=row]")?.getAttribute("aria-label");
export const folded = () => {
  const attrs = {};
  attrs.hidden = "until-found";
  return attrs;
};
export const hide = (button) => {
  const reset = button;
  reset.hidden = true;
};
export const Paint = Mount.make("Paint", {}, (box: HTMLElement) => {
  box.style.setProperty("--lf-height", "1px");
  const marks = document.createElement("div");
  marks.setAttribute("class", "marks");
  box.append(marks);
  tint(box);
  shade(box);
  shade(document.body);
  dim(box);
  [document.body].forEach(dim);
  box.querySelector("button").setAttribute("aria-pressed", "true");
  box.remove();
  return Effect.void;
});
export const Draw = Mount.make("Draw", {}, (box: HTMLElement) => {
  fill(box);
  box.querySelector("svg").setAttribute("role", "img");
  box.parentElement.setAttribute("data-drawn", "");
  return Effect.void;
});
export const Stage = Mount.make("Stage", {}, (box: HTMLElement) => {
  const root = shadowStage(box, []);
  root.querySelector("input").setAttribute("name", "files");
  shadowStage(document.body, []).querySelector("p").remove();
  return Effect.void;
});
const fill = (node: HTMLElement) => {
  node.innerHTML = "<svg></svg>";
};
export const tint = (node: HTMLElement) => node.setAttribute("data-tint", "");
const shade = (node: Element) => node.setAttribute("data-shade", "");
const dim = (node: Element) => node.setAttribute("data-dim", "");
export const fragmentOf = (markup: string, list: HTMLElement) => {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  for (const link of parsed.content.querySelectorAll("a")) {
    link.removeAttribute("target");
    link.parentElement.removeAttribute("hidden");
  }
  const item = parsed.content.firstElementChild;
  list.append(item);
  item.setAttribute("data-moved", "");
  return parsed.content;
};
const counts = new WeakMap<readonly string[], { counts: number }>();
const countOf = (labels: readonly string[]) => {
  let count = counts.get(labels);
  if (!count) counts.set(labels, (count = { counts: labels.length }));
  return count.counts;
};
const hits = new WeakMap<object, number[]>();
export const hitsOf = (key: object) => {
  const hit = hits.get(key);
  if (hit) return hit;
  const made = [1];
  hits.set(key, made);
  return made;
};
export const Count = Html.component({ name: "Count" }).make({
  view: (h, model) => h.span.children(String(countOf(model.labels))),
});
const lasts = new WeakMap<object, number>();
export const changed = (key: object, value: number) => {
  const last = lasts.get(key);
  if (last === value) return false;
  lasts.set(key, value);
  return true;
};
const boxes = new WeakMap<HTMLElement, number>();
export const boxOf = (node: HTMLElement) => {
  let box = boxes.get(node);
  if (!box) boxes.set(node, (box = 1));
  return box;
};
"""
SIZE = """\
export const Size = Mount.make("Size", {}, (box) => box.style.setProperty("--w", "1px"));
"""
# A helper a widget module keeps in a folder of its own.
HELPER = """\
export let pending = 0;
export const label = (node) => node.getAttribute("aria-label");
"""


def test_the_census_reads_widget_modules_and_their_base(tmp_path, monkeypatch):
    runtime(tmp_path, monkeypatch)
    widget = tmp_path / "packages/rows/widgets/lf-rows.ts"
    widget.parent.mkdir(parents=True)
    widget.write_text(WIDGET)
    helper = widget.parent / "internal/queue.ts"
    helper.parent.mkdir()
    helper.write_text(HELPER)
    subprocess.run(["git", "-C", tmp_path, "add", "."], check=True)
    subprocess.run(
        ["git", "-C", tmp_path, "-c", "user.name=t", "-c", "user.email=t@t"]
        + ["commit", "-qm", "widget"],
        check=True,
    )
    # The base holds the widget modules too, so their sites are no growth. A capital
    # receiver such as Effect's `Array` is a module, a function's own `let` that only it
    # changes holds nothing between calls, a collection the module never changes is no
    # state, and a class that changes its fields holds state, counted at the class and
    # in the Mount that makes one. A helper's reach for `location` makes `init` impure
    # though a parameter elsewhere is named `location`, while a callback `update` makes
    # for later and a view's own Map named as a module Map don't; a field of a record is
    # no element's, though a name bound to a record elsewhere may be one.
    #
    # The end-state forms are listed apart. A Mount's work on its own box, and in a
    # helper it alone hands the box to, is the box's; a node it makes, a tree read from
    # the box, the write through it, a write that moves the box, and a helper that is
    # exported, handed on or handed another node too stay, but for a read into a box
    # whose whole content its Mount writes or in the stage `shadowStage` builds on it,
    # though not one out of it, nor into another node's stage. A template's parse
    # and the reads down from it are detached, but for a read up from it and a node the
    # code moves out of it. A WeakMap that
    # only fills a missed lookup is a memo, whichever way the function returns the hit,
    # and a view calling it is pure; one that tracks the last value or is keyed by an
    # element stays module state.
    written = run("--write")
    assert written.exit_code == 0
    assert "Check by review" not in written.output
    inventory = (tmp_path / effect_census.INVENTORY).read_text().splitlines()
    assert [line for line in inventory if "packages/" in line] == [
        f"{kind}\tpackages/rows/widgets/{module}.ts\t{declaration}\t{sites}"
        for kind, module, declaration, sites in [
            ("dom-read", "internal/queue", "label", 1),
            ("dom-read", "lf-rows", "Draw", 1),
            ("dom-read", "lf-rows", "Paint", 1),
            ("dom-read", "lf-rows", "Stage", 1),
            ("dom-read", "lf-rows", "fragmentOf", 1),
            ("dom-read", "lf-rows", "labelOf", 2),
            ("dom-write", "lf-rows", "Draw", 1),
            ("dom-write", "lf-rows", "Paint", 4),
            ("dom-write", "lf-rows", "Stage", 1),
            ("dom-write", "lf-rows", "dim", 1),
            ("dom-write", "lf-rows", "fragmentOf", 3),
            ("dom-write", "lf-rows", "hide", 1),
            ("dom-write", "lf-rows", "shade", 1),
            ("dom-write", "lf-rows", "tint", 1),
            ("element-channel", "lf-rows", "Follow", 2),
            ("element-channel", "lf-rows", "Rows", 1),
            ("impure-component", "lf-rows", "Rows", 4),
            ("module-state", "internal/queue", "pending", 1),
            ("module-state", "lf-rows", "Dimmer", 1),
            ("module-state", "lf-rows", "Light", 1),
            ("module-state", "lf-rows", "boxes", 1),
            ("module-state", "lf-rows", "drawn", 1),
            ("module-state", "lf-rows", "lasts", 1),
            ("module-state", "lf-rows", "made", 1),
            ("module-state", "lf-rows", "rows", 1),
            ("stateful-mount", "lf-rows", "Follow", 3),
            ("detached-parse", "lf-rows", "fragmentOf", 5),
            ("memo", "lf-rows", "counts", 1),
            ("memo", "lf-rows", "hits", 1),
            ("mount-box", "lf-rows", "Draw", 2),
            ("mount-box", "lf-rows", "Follow", 2),
            ("mount-box", "lf-rows", "Paint", 2),
            ("mount-box", "lf-rows", "Stage", 2),
            ("mount-box", "lf-rows", "fill", 1),
        ]
    ]
    assert "\t".join(effect_census.END_STATE_HEADER) in inventory
    # An end-state form may grow; the old architecture's growth is reported.
    widget.write_text(WIDGET + "let more = 0;\n" + SIZE)
    grown = run("--write")
    assert grown.exit_code == 0
    assert "packages/rows/widgets/lf-rows.ts\tmore\t+1" in grown.output
    assert "Size" not in grown.output


EFFECT_FORMS = """\
import { Command, Effect } from "/vendor/effect-ui.js";
export const Leave = Command.make("Leave", {}, () =>
  Effect.sync(() => {
    // Effect's own form: effect/src/ui/kit/Menu.ts:1532, a read of focus as the act
    // moves it.
    const here = document.activeElement;
    const inside = document.body.contains(here);

    return inside && document.activeElement;
  }),
);
export const Stay = Command.make("Stay", {}, () =>
  Effect.sync(() => document.activeElement),
);
export function fragmentOf(markup: string, wide: boolean) {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  const [first] = parsed.content.childNodes;
  (wide ? first : parsed).textContent = "";
  const title = wide ? parsed.content.querySelector("title") : null;
  title?.remove();
  return [...parsed.content.children].some((child) => child.matches("code"));
}
"""


def test_the_census_lists_effect_s_own_forms_apart_and_follows_a_parse(
    tmp_path, monkeypatch
):
    runtime(tmp_path, monkeypatch)
    widget = tmp_path / "packages/forms/widgets/lf-forms.ts"
    widget.parent.mkdir(parents=True)
    widget.write_text(EFFECT_FORMS)
    # A paragraph a comment marks as Effect's own form, citing the file of Effect's
    # that does the same, lists its sites apart; the statement after a blank line, and
    # the same read unmarked, stay. A parse is followed through a conditional, a member
    # a declaration takes from its list and an iteration's callback.
    assert run("--write").exit_code == 0
    inventory = (tmp_path / effect_census.INVENTORY).read_text().splitlines()
    assert [line for line in inventory if "packages/" in line] == [
        "dom-read\tpackages/forms/widgets/lf-forms.ts\tLeave\t1",
        "dom-read\tpackages/forms/widgets/lf-forms.ts\tStay\t1",
        "detached-parse\tpackages/forms/widgets/lf-forms.ts\tfragmentOf\t7",
        "effect-form\tpackages/forms/widgets/lf-forms.ts\tLeave\t2",
    ]

    # A citation of a file Effect doesn't hold fails the census.
    widget.write_text(
        EFFECT_FORMS.replace(
            "effect/src/ui/kit/Menu.ts:1532", "effect/src/ui/kit/Nope.ts:1"
        )
    )
    refused = run("--write")
    assert refused.exit_code != 0
    assert "which Effect doesn't hold" in refused.output
