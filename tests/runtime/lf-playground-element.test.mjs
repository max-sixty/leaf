/* The playground mounted in a single-tree `AuthoredTree` + `Seat`: which of the form's
   controls are its fields, what its drawing writes into the author's nodes, and the
   field values it reflects on itself, where a page's styles and scripts read them. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { drawSettled, mountTree } from "./mount-tree.mjs";
import { markPagePresented } from "/runtime/readings/presentation.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import "../../packages/playground/widgets/lf-playground.js";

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

/** Mount a playground written as `markup` via `AuthoredTree` + `Seat`. */
async function playground(id, markup, attrs = "") {
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-playground-preset": {},
    "lf-playground-setting": {},
    "lf-sample": {},
    $modules: { "lf-playground": true },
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
async function refusals(id, markup) {
  /** @type {string[]} */
  const errors = [];
  const onError = (event) => errors.push(String(event.error ?? event.message));
  document.body.addEventListener("error", onError);
  const pg = await playground(id, markup);
  document.body.removeEventListener("error", onError);
  pg.close();
  return errors.join("\n");
}

test("a playground reads its own fields and leaves quoted fields and nested playgrounds alone", async () => {
  const pg = await playground(
    "quoted-fields-drawing",
    `
    <form><input name="tone" value="quiet"><button>Use it</button></form>
    <lf-sample data-lf-exhibit>
      <input name="tone" value="quoted"><input type="checkbox" name="quoted" checked>
    </lf-sample>
    <form><input name="case" value="small"><input name="tone" value="shadowed"></form>
    <input name="other" value="unread">
    <lf-playground-output><output for="tone"></output>
      <lf-sample data-lf-exhibit><lf-playground id="quoted-output-drawing">
        <form><input name="tone" value="quoted"><input name="inner-tone" value="independent"></form>
        <lf-playground-output><output for="tone"></output>
          <output for="inner-tone"></output></lf-playground-output>
      </lf-playground></lf-sample>
    </lf-playground-output>`,
  );
  try {
    assert.deepEqual(valuesOf(pg.host), { tone: "quiet", case: "small" });
    const output = pg.host.querySelector("lf-playground-output");
    assert.equal(
      output?.querySelector(':scope > output[for="tone"]')?.textContent,
      "quiet",
    );
    assert.deepEqual(
      [...(output?.querySelectorAll("lf-sample output") ?? [])].map(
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

test("an unrecorded playground edit survives remounts and syncs across mounted copies", async () => {
  const markup = `<form><input name="title" value="Field note"><input type="hidden" name="regions" value='["eu"]'><button>Use it</button></form><p>Preview</p><lf-playground-output><output for="title"></output></lf-playground-output>`;
  const edited = { title: "Draft words", regions: '["us"]' };
  const pg1 = await playground("carried-edit", markup);
  const pg2 = await playground("carried-edit", markup);
  try {
    await set(pg1.host, "title", edited.title);
    await set(pg1.host, "regions", edited.regions);
    assert.deepEqual(valuesOf(pg2.host), edited);
    assert.equal(
      /** @type {HTMLInputElement} */ (pg2.host.querySelector('[name="title"]')).value,
      edited.title,
    );
    pg1.close();
    pg2.close();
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
    pg1.close();
    pg2.close();
  }
});

test("the author's nodes stay direct children of the playground and keep their names", async () => {
  const { authored, named } = await import("/runtime/readings/passages.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  const pg = await playground(
    "placed-names",
    `<form><label id="tone">Tone <input name="tone" value="quiet"></label><button>Use it</button></form>
    <p id="candidate">A quiet card</p>Loose authored words.
    <lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    const candidate = pg.host.querySelector("#candidate");
    assert.equal(candidate?.parentElement, pg.host);
    assert.equal(pg.host.querySelector("form")?.parentElement, pg.host);
    assert.equal(named(readAtom, candidate), "A quiet card");
    assert.equal(
      named(readAtom, pg.host.querySelector("#tone")).startsWith("Tone"),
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
    <lf-playground-output>Use <output for="q"></output><span id="unit"></span>.</lf-playground-output>`,
  );
  try {
    const output = pg.host.querySelector("lf-playground-output");
    /** @type {HTMLElement} */ (pg.host.querySelector("#unit")).textContent = " px";
    await set(pg.host, "q", "1.5");
    assert.equal(output?.textContent, "Use 1.5 px.");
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
      <lf-playground-preset id="big" label="Big"><lf-playground-setting for="size" value="9"></lf-playground-setting></lf-playground-preset>
    </form>`,
  );
  try {
    const form = /** @type {HTMLFormElement} */ (pg.host.querySelector("form"));
    const shown = /** @type {HTMLOutputElement} */ (form.querySelector("output"));
    const size = /** @type {HTMLInputElement} */ (form.elements.namedItem("size"));
    assert.equal(shown.textContent, "5");
    form.addEventListener("input", () => (shown.textContent = `${size.value} m`));
    await set(pg.host, "size", "7");
    assert.equal(shown.textContent, "7 m");
    /** @type {HTMLButtonElement} */ (form.querySelector("button")).click();
    await drawSettled();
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
      <lf-playground-preset id="other" label="Other">
        <lf-playground-setting for="stall" value="c"></lf-playground-setting>
        <lf-playground-setting for="extra" value="y"></lf-playground-setting>
      </lf-playground-preset></form>`,
  );
  try {
    /** @type {unknown[]} */
    const heard = [];
    pg.host.addEventListener("change", ({ target }) => {
      const { value, checked } = /** @type {HTMLInputElement} */ (target);
      heard.push([value, checked]);
    });
    /** @type {HTMLButtonElement} */ (pg.host.querySelector("button")).click();
    await drawSettled();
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
      <lf-playground-preset id="small" label="Small"><lf-playground-setting for="size" value="3"></lf-playground-setting></lf-playground-preset>
      <lf-playground-preset id="usual" label="Usual"><lf-playground-setting for="size" value="12"></lf-playground-setting></lf-playground-preset>
    </form>`,
  );
  try {
    const form = /** @type {HTMLFormElement} */ (pg.host.querySelector("form"));
    const [size, area] = form.querySelectorAll("input");
    size?.addEventListener("input", () => {
      area.value = String(Number(size.value) ** 2);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const press = async (id) => {
      /** @type {HTMLButtonElement} */ (form.querySelector(`#${id} button`)).click();
      await drawSettled();
    };
    await press("small");
    assert.deepEqual(valuesOf(pg.host), { size: "3", area: "9" });
    await set(pg.host, "size", "");
    assert.deepEqual(valuesOf(pg.host), { size: "", area: "0" });
    await press("usual");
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
    <lf-playground-preset id="preset-errors" label="Error filter">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
      <lf-playground-setting for="filters" value='{"level":"error"}'></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>
    <lf-playground-output>Apply it.</lf-playground-output>`,
  );
  try {
    const preset = /** @type {HTMLButtonElement} */ (
      pg.host.querySelector(".lf-playground-preset")
    );
    assert.equal(preset.getAttribute("aria-pressed"), "false");
    preset.click();
    await drawSettled();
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
  const heard = async (markup, button = "<button>Send</button>") => {
    mock.resetCalls();
    (await playground("heard", `<form>${markup}${button}</form>`)).close();
    return mock.calls.map(({ arguments: [words] }) => words).join();
  };
  assert.match(
    await heard('<input name="plan"><textarea id="why"></textarea>'),
    /doesn't record <textarea id="why">, which has no name/,
  );
  assert.match(
    await heard('<input type="range" id="days">', ""),
    /doesn't record <input id="days" type="range">/,
  );
  assert.equal(await heard('<input name="plan"><input form="" type="search">'), "");
});

test("a playground its author got wrong says what to change", async () => {
  const output = "<lf-playground-output>Use it.</lf-playground-output>";
  const field = '<input type="range" name="gap" min="0" max="10" step="5" value="5">';
  const preset = (name, value) =>
    `<lf-playground-preset id="p" label="Strict"><lf-playground-setting for="${name}" value="${value}"></lf-playground-setting></lf-playground-preset>`;
  for (const [markup, words] of [
    [
      '<form><input name="plan"><button name="plan" value="a">A</button></form>',
      "plan names both a field and a submit button",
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
      '<form><button>A</button></form><form><input name="wide"></form>' +
        '<lf-playground-output><output for="wide"></output></lf-playground-output>',
      "names a field the form doesn't send",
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
      `${field}${preset("gap", "40")}${output}`,
      "preset Strict sets gap to 40, which it can't hold",
    ],
    [
      `<select name="size"><option>S</option><option>L</option></select>${preset("size", "M")}${output}`,
      "preset Strict sets size to M, which it can't hold; it holds S, L",
    ],
  ])
    assert.ok(
      (
        await refusals(
          "wrong",
          markup.startsWith("<form") || markup.startsWith("<p")
            ? markup
            : `<form>${markup}</form>`,
        )
      ).includes(words),
      `expected “${words}” for ${markup}`,
    );
});

// A preset is named by one word wherever Leaf names it: the comment box and the aim read
// its drawn element, and a thread's place reads its Source (records/thread/messages.js,
// `anchorPlaceWith`), so the drawing carries no word of its own the Source lacks.
test("a preset's word is the same drawn and read from its Source", async () => {
  const { kindWord } = await import("/runtime/readings/addressable-names.js");
  const { drawnFrom } = await import("/runtime/base/ui-marks.js");
  const pg = await playground(
    "named-preset-playground",
    `
    <form><label>Tone <input name="tone" value="calm"></label><button>Use it</button></form>
    <lf-playground-preset id="preset-tight" label="Tight list">
      <lf-playground-setting for="tone" value="urgent"></lf-playground-setting>
    </lf-playground-preset>
    <p>Preview</p>
    <lf-playground-output>Use it.</lf-playground-output>`,
  );
  try {
    const drawn = /** @type {Element} */ (pg.host.querySelector("#preset-tight"));
    const source = drawnFrom(drawn);
    assert.ok(source, "the preset is drawn from its Source");
    assert.equal(kindWord(drawn), "playground preset");
    assert.equal(kindWord(source), kindWord(drawn));
  } finally {
    pg.close();
  }
});

test("a playground's output keeps block breaks when read as lines", async () => {
  const { says } = await import("/runtime/readings/passages.js");
  const pg = await playground(
    "block-instruction",
    `<form><input name="stream" value="checkout"><button>Use these settings</button></form>
    <lf-playground-output>
      <p>Implement <output for="stream"></output> alerts.</p>
      <ul><li>Region: eu-west-1</li><li>Keep the stable release available.</li></ul>
      <p>Record these settings.<br>Show me the config diff.</p>
      <pre>mode: stable
  </pre>
    </lf-playground-output>`,
  );
  try {
    const output = pg.host.querySelector("lf-playground-output");
    assert.ok(output);
    assert.equal(
      says(output, { format: "lines" }).trim(),
      "Implement checkout alerts.\nRegion: eu-west-1\nKeep the stable release available." +
        "\nRecord these settings.\nShow me the config diff.\nmode: stable",
    );
  } finally {
    pg.close();
  }
});

test("a quoted playground takes no input and sends nothing", async () => {
  adoptRegistry({
    "lf-playground": {},
    "lf-playground-output": {},
    "lf-sample": { exhibit: { when: { interactive: [false] } } },
    $modules: { "lf-playground": true },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML = `<lf-sample><lf-playground id="quoted">
    <form><input name="tone" value="quiet"><button>Use it</button></form>
    <lf-playground-output><output for="tone"></output></lf-playground-output>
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
