/* The playground mounted in a single-tree `AuthoredTree` + `Seat`: which of the form's
   controls are its fields, what its drawing writes into the author's nodes, and the
   field values it reflects on itself, where a page's styles and scripts read them. */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled } from "./mount-tree.mjs";
import { markPagePresented } from "/runtime/readings/presentation.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import "../../packages/playground/widgets/lf-playground.js";

const { mountTree } = useBoot();

markPagePresented();

const FIELD = "data-lf-playground-field-";
/** Each field's value as the playground reflects it. */
const valuesOf = (host) =>
  Object.fromEntries(
    [...host.attributes]
      .filter(({ name }) => name.startsWith(FIELD))
      .map(({ name, value }) => [name.slice(FIELD.length), value]),
  );
/** Set a field as a page script records an edit. */
const set = async (host, name, value) => {
  const field = /** @type {HTMLInputElement} */ (
    host.querySelector(`[name="${name}"]`)
  );
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await drawSettled();
  return field;
};

/** Press a preset, as the browser tells the playground it names: this DOM runs no command. */
const press = async (host, button) => {
  const { command } = button.attributes;
  host.dispatchEvent(
    Object.assign(new Event("command"), { command: command.value, source: button }),
  );
  await drawSettled();
};

/** Mount a playground written as `markup` via `AuthoredTree` + `Seat`. */
async function playground(id, markup, attrs = "") {
  adoptRegistry({
    "lf-playground": {},
    "lf-sample": {},
    $modules: { "lf-playground": "widgets/lf-playground.js" },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-playground id="${id}" ${attrs}>${markup}</lf-playground>`;
  const tree = mountTree(container, walkSource(tpl.content));
  await drawSettled();
  const host = /** @type {HTMLElement} */ (container.querySelector(`#${id}`));
  return {
    container,
    host,
    tree,
    close: () => {
      tree.close();
      container.remove();
    },
  };
}

/** The errors a playground written as `markup` reports as it draws. */
async function refusals(id, markup, attrs = "") {
  /** @type {string[]} */
  const errors = [];
  const onError = (event) => errors.push(String(event.error ?? event.message));
  window.addEventListener("error", onError);
  const pg = await playground(id, markup, attrs);
  window.removeEventListener("error", onError);
  pg.close();
  return errors.join("\n");
}

test("a playground reads its own fields and leaves quoted fields and nested playgrounds alone", async () => {
  const pg = await playground(
    "quoted-fields-drawing",
    `
    <form><input name="tone" value="quiet"><button>Use it</button></form>
    <lf-sample data-lf-readonly>
      <input name="tone" value="quoted"><input type="checkbox" name="quoted" checked>
    </lf-sample>
    <form><input name="case" value="small"><input name="tone" value="shadowed"></form>
    <input name="other" value="unread">
    <output name="summary"><output for="tone"></output>
      <lf-sample data-lf-readonly><lf-playground id="quoted-output-drawing" settled>
        <form><input name="tone" value="quoted"><input name="inner-tone" value="independent"></form>
        <output name="summary"><output for="tone"></output>
          <output for="inner-tone"></output></output>
      </lf-playground></lf-sample>
    </output>`,
  );
  try {
    assert.deepEqual(valuesOf(pg.host), { tone: "quiet", case: "small" });
    const output = pg.host.querySelector("output[name=summary]");
    assert.equal(
      output?.querySelector(':scope > output[for="tone"]')?.textContent,
      "quiet",
    );
    assert.deepEqual(
      [...(output?.querySelectorAll("lf-sample output[for]") ?? [])].map(
        (slot) => slot.textContent,
      ),
      ["quoted", "independent"],
    );
  } finally {
    pg.close();
  }
});

test("a field takes any name its form does, and CSS reads the names it can write", async () => {
  const form =
    '<form><input name="What he can cook"><input name="night" value="Thursday"><button>Send</button></form>';
  assert.equal(await refusals("any-name", form), "");
  const pg = await playground("any-name", form);
  assert.deepEqual(valuesOf(pg.host), { night: "Thursday" });
  pg.close();
});

test("an edit to a field named as something every object inherits outlasts a remount", async () => {
  const form =
    '<form><input name="__proto__" value="a"><input name="constructor" value="b"><button>Send</button></form>';
  let pg = await playground("inherited-names", form);
  await set(pg.host, "__proto__", "c");
  await set(pg.host, "constructor", "d");
  pg.close();
  pg = await playground("inherited-names", form);
  assert.deepEqual(Object.entries(valuesOf(pg.host)), [
    ["__proto__", "c"],
    ["constructor", "d"],
  ]);
  pg.close();
});

test("an unrecorded playground edit survives a remount", async () => {
  const markup = `<form><input name="title" value="Field note"><input type="hidden" name="regions" value='["eu"]'><button>Use it</button></form><p>Preview</p><output name="summary"><output for="title"></output></output>`;
  const edited = { title: "Draft words", regions: '["us"]' };
  const pg = await playground("carried-edit", markup);
  try {
    await set(pg.host, "title", edited.title);
    await set(pg.host, "regions", edited.regions);
    pg.close();
    const remounted = await playground("carried-edit", markup);
    try {
      assert.deepEqual(valuesOf(remounted.host), edited);
      assert.equal(
        /** @type {HTMLInputElement} */ (remounted.host.querySelector('[name="title"]'))
          .value,
        edited.title,
      );
    } finally {
      remounted.close();
    }
  } finally {
    pg.close();
  }
});

test("the author's nodes stay direct children of the playground and keep their names", async () => {
  const { authored, contentLabel } = await import("/runtime/readings/passages.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const pg = await playground(
    "placed-names",
    `<form><label id="tone">Tone <input name="tone" value="quiet"></label><button>Use it</button></form>
    <p id="candidate">A quiet card</p>Loose authored words.
    <output name="summary">Use it.</output>`,
  );
  try {
    const candidate = pg.host.querySelector("#candidate");
    assert.equal(candidate?.parentElement, pg.host);
    assert.equal(pg.host.querySelector("form")?.parentElement, pg.host);
    assert.equal(contentLabel(readAtom, candidate), "A quiet card");
    assert.equal(
      contentLabel(readAtom, pg.host.querySelector("#tone")).startsWith("Tone"),
      true,
    );
    const loose = [...pg.host.childNodes].find((node) =>
      node.textContent?.includes("Loose authored words."),
    );
    assert.ok(loose);
    assert.equal(authored(pg.host)(loose), true);
  } finally {
    pg.close();
  }
});

test("a page script's words in the output stand while the readings beside them follow their fields", async () => {
  const pg = await playground(
    "script-words",
    `
    <form><input type="range" name="q" min="0" max="5" step="0.5" value="3"><button>Use it</button></form>
    <p>Preview</p>
    <output name="summary">Use <output for="q"></output><span id="unit"></span>.</output>`,
  );
  try {
    const output = pg.host.querySelector("output[name=summary]");
    /** @type {HTMLElement} */ (pg.host.querySelector("#unit")).textContent = " px";
    await set(pg.host, "q", "1.5");
    assert.equal(output?.textContent, "Use 1.5 px.");
  } finally {
    pg.close();
  }
});

test("a playground with Leaf's controls reads a form inside the author's own wrapper", async () => {
  const pg = await playground(
    "wrapped-form",
    '<div><form><input name="tone" value="quiet"><button>Use it</button></form></div>',
    'controls="top"',
  );
  try {
    assert.deepEqual(valuesOf(pg.host), { tone: "quiet" });
    await set(pg.host, "tone", "loud");
    assert.deepEqual(valuesOf(pg.host), { tone: "loud" });
  } finally {
    pg.close();
  }
});

test("a second form reaches the preview and stays out of what is sent", async () => {
  const pg = await playground(
    "scene-form",
    `
    <form><input name="tone" value="calm"><button>Use it</button></form>
    <form><label><input type="radio" name="scene" value="a" checked> A</label>
      <label><input type="radio" name="scene" value="b"> B</label></form>
    <p>Seen in <output for="scene" id="scene-shown"></output></p>`,
  );
  try {
    assert.deepEqual(valuesOf(pg.host), { tone: "calm", scene: "a" });
    const b = /** @type {HTMLInputElement} */ (
      pg.host.querySelector('input[name="scene"][value="b"]')
    );
    b.checked = true;
    b.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.deepEqual(valuesOf(pg.host), { tone: "calm", scene: "b" });
    assert.equal(pg.host.querySelector("#scene-shown")?.textContent, "b");
  } finally {
    pg.close();
  }
});

test("a page's own script keeps its output, and hears the fields Leaf sets", async () => {
  const pg = await playground(
    "page-script",
    `
    <form><label>Size <input type="range" id="size-range" name="size" min="0" max="10" value="5"></label>
      <output for="size-range"></output>
      <button id="big" commandfor="page-script" command="--set" value="size=9">Big</button>
    </form>`,
    "settled",
  );
  try {
    const form = /** @type {HTMLFormElement} */ (pg.host.querySelector("form"));
    const shown = /** @type {HTMLOutputElement} */ (form.querySelector("output"));
    const size = /** @type {HTMLInputElement} */ (form.elements.namedItem("size"));
    assert.equal(shown.textContent, "5");
    form.addEventListener("input", () => (shown.textContent = `${size.value} m`));
    await set(pg.host, "size", "7");
    assert.equal(shown.textContent, "7 m");
    await press(pg.host, form.querySelector("button"));
    assert.equal(shown.textContent, "9 m");
  } finally {
    pg.close();
  }
});

test("a page's script hears a group's change from the radio picked and each box turned", async () => {
  const box = (name, type, value, on = "") =>
    `<input type="${type}" name="${name}" value="${value}" ${on}>`;
  const pg = await playground(
    "group-events",
    `<form>
      ${box("stall", "radio", "a", "checked")}${box("stall", "radio", "b")}${box("stall", "radio", "c")}
      ${box("extra", "checkbox", "x", "checked")}${box("extra", "checkbox", "y")}${box("extra", "checkbox", "z")}
      <button id="other" commandfor="group-events" command="--set" value="stall=c&amp;extra=y">Other</button></form>`,
    "settled",
  );
  try {
    /** @type {unknown[]} */
    const heard = [];
    pg.host.addEventListener("change", ({ target }) => {
      const { value, checked } = /** @type {HTMLInputElement} */ (target);
      heard.push([value, checked]);
    });
    await press(pg.host, pg.host.querySelector("button"));
    assert.deepEqual(heard, [
      ["c", true],
      ["x", false],
      ["y", true],
    ]);
  } finally {
    pg.close();
  }
});

test("a field a script derives as Leaf sets another is recorded, and so is a return to the start", async () => {
  const pg = await playground(
    "derived-field",
    `
    <form><input type="number" name="size" value="12"><input type="hidden" name="area" value="144">
      <button id="small" commandfor="derived-field" command="--set" value="size=3">Small</button>
      <button id="usual" commandfor="derived-field" command="--set" value="size=12">Usual</button>
    </form>`,
    "settled",
  );
  try {
    const form = /** @type {HTMLFormElement} */ (pg.host.querySelector("form"));
    const [size, area] = form.querySelectorAll("input");
    size?.addEventListener("input", () => {
      area.value = String(Number(size.value) ** 2);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(pg.host, form.querySelector("#small"));
    assert.deepEqual(valuesOf(pg.host), { size: "3", area: "9" });
    await set(pg.host, "size", "");
    assert.deepEqual(valuesOf(pg.host), { size: "", area: "0" });
    await press(pg.host, form.querySelector("#usual"));
    assert.deepEqual(valuesOf(pg.host), { size: "12", area: "144" });
  } finally {
    pg.close();
  }
});

test("a preset sets a control and a hidden field together, and reads pressed while both hold", async () => {
  const pg = await playground(
    "data-preset",
    `
    <form>
      <label>Tone <input name="tone" value="calm"></label>
      <input type="hidden" name="filters" value='{"level":"info"}'>
    <button>Use it</button></form>
    <button id="preset-errors" commandfor="data-preset" command="--set" value='tone=urgent&amp;filters={"level":"error"}'>Error filter</button>
    <p>Preview</p>
    <output name="summary">Apply it.</output>`,
  );
  try {
    const preset = /** @type {HTMLButtonElement} */ (
      pg.host.querySelector('[command="--set"]')
    );
    assert.equal(preset.getAttribute("aria-pressed"), "false");
    await press(pg.host, preset);
    assert.deepEqual(valuesOf(pg.host), {
      tone: "urgent",
      filters: '{"level":"error"}',
    });
    assert.equal(preset.getAttribute("aria-pressed"), "true");
    await set(pg.host, "filters", '{"level":"warn"}');
    assert.equal(preset.getAttribute("aria-pressed"), "false");
  } finally {
    pg.close();
  }
});

test("an author hears of a field its form would leave out, and of none kept out on purpose", async (t) => {
  const { mock } = t.mock.method(console, "warn", () => {});
  const heard = async (markup, attrs = "") => {
    mock.resetCalls();
    const button = attrs === "settled" ? "" : "<button>Send</button>";
    (await playground("heard", `<form>${markup}${button}</form>`, attrs)).close();
    return mock.calls.map(({ arguments: [words] }) => words).join();
  };
  assert.match(
    await heard('<input name="plan"><textarea id="why"></textarea>'),
    /doesn't record <textarea id="why".*>, which has no name/,
  );
  assert.match(
    await heard('<input type="range" id="days">', "settled"),
    /doesn't record <input type="range" id="days">/,
  );
});

test("a playground that asks with no button to send it says so, and one that only explores is settled", async () => {
  const explores = '<form><input type="range" name="gap" value="5"></form>';
  assert.match(
    await refusals("no-send", explores),
    /give its <form> a submit button, or mark one that only explores `settled`/,
  );
  assert.equal(await refusals("no-send", explores, "settled"), "");
});

test("a playground its author got wrong says what to change", async () => {
  const output = '<output name="summary">Use it.</output>';
  const field = '<input type="range" name="gap" min="0" max="10" step="5" value="5">';
  const preset = (name, value) =>
    `<button id="p" commandfor="wrong" command="--set" value="${name}=${value}">Strict</button>`;
  for (const [markup, words] of [
    [
      '<form><input name="plan"><button name="plan" value="a">A</button></form>',
      "plan names both a field and a submit button",
    ],
    [
      '<form><input name="plan"><button>A</button><button>B</button></form>',
      "submit buttons A and B have no name, so the answer can't say which was pressed",
    ],
    [
      '<form><input type="file" name="plan"><button>A</button></form>',
      "field plan is a file, which a choice can't hold",
    ],
    ["<p>Preview</p>", "playground needs a <form> holding its fields"],
    [
      "<form><button>A</button></form><form><button>B</button></form>",
      "playground sends one form, and two have a submit button",
    ],
    ['<form><output for="gone"></output></form>', '<output for="gone"> names no field'],
    [
      '<form><input type="password" name="key"><output for="key"></output></form>',
      '<output for="key"> names no field, or one with no value to show, such as a password',
    ],
    [
      `<input type="radio" name="pick" value="a" checked><input type="radio" name="pick" value="a">${output}`,
      "field pick has two controls of value a; give each a value of its own",
    ],
    [
      `<label><input type="checkbox" name="food"> Soup</label><label><input type="checkbox" name="food"> Rice</label>${output}`,
      "field food has two controls of value on; give each a value of its own",
    ],
    [
      `${field}${preset("cutoff", "10")}${output}`,
      "preset Strict names no field cutoff",
    ],
    [
      `${field}${preset("gap", "7")}${output}`,
      "preset Strict sets gap to 7, which it can't hold",
    ],
    [
      `<input type="number" name="wait">${preset("wait", "soon")}${output}`,
      "preset Strict sets wait to soon, which it can't hold",
    ],
    [
      `<select name="size"><option>S</option><option>L</option></select>${preset("size", "M")}${output}`,
      "preset Strict sets size to M, which it can't hold",
    ],
    [
      `<input type="radio" name="glaze" value="matt"><input type="radio" name="glaze" value="gloss">${preset("glaze", "")}${output}`,
      "preset Strict sets glaze to nothing, which it can't hold",
    ],
  ])
    assert.ok(
      (
        await refusals(
          "wrong",
          markup.startsWith("<form") || markup.startsWith("<p")
            ? markup
            : `<form>${markup}</form>`,
          "settled",
        )
      ).includes(words),
      `expected “${words}” for ${markup}`,
    );
});

test("a quoted playground takes no input and sends nothing", async () => {
  adoptRegistry({
    "lf-playground": {},
    "lf-sample": {},
    $modules: { "lf-playground": "widgets/lf-playground.js" },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-sample><lf-playground id="quoted">
    <form><input name="tone" value="quiet"><button>Use it</button></form>
    <output name="summary"><output for="tone"></output></output>
  </lf-playground></lf-sample>`;
  const tree = mountTree(container, walkSource(tpl.content));
  try {
    await drawSettled();
    const field = /** @type {HTMLInputElement} */ (
      container.querySelector('input[name="tone"]')
    );
    assert.equal(field.disabled, true);
    assert.equal(field.form?.querySelector("button")?.disabled, true);
    assert.equal(container.querySelector("output")?.textContent, "quiet");
  } finally {
    tree.close();
    container.remove();
  }
});

test("a script hears what Reset put back, a group left with none picked included", async () => {
  const pg = await playground(
    "resets",
    `<form>
      <input name="title" value="Field note">
      <label><input type="radio" name="fit" value="wide"> Wide</label>
      <label><input type="radio" name="fit" value="narrow"> Narrow</label>
      <select name="day"><option>Mon</option><option>Tue</option></select>
      <select name="day"><option>Mon</option><option>Tue</option></select>
      <button type="reset">Reset</button><button>Use it</button>
    </form>`,
  );
  try {
    const form = /** @type {HTMLFormElement} */ (pg.host.querySelector("form"));
    let heard = {};
    form.addEventListener("input", () => {
      const data = new window.FormData(form);
      heard = {
        title: data.get("title"),
        fit: data.get("fit"),
        days: data.getAll("day"),
      };
    });
    await set(pg.host, "title", "Ridge note");
    const wide = /** @type {HTMLInputElement} */ (form.querySelector('[value="wide"]'));
    wide.checked = true;
    wide.dispatchEvent(new Event("input", { bubbles: true }));
    const [, later] = form.querySelectorAll("select");
    later.value = "Tue";
    later.dispatchEvent(new Event("input", { bubbles: true }));
    await drawSettled();
    assert.deepEqual(heard, { title: "Ridge note", fit: "wide", days: ["Mon", "Tue"] });
    form.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }));
    await drawSettled();
    assert.deepEqual(heard, { title: "Field note", fit: null, days: ["Mon", "Mon"] });
  } finally {
    pg.tree.close();
    pg.container.remove();
  }
});
