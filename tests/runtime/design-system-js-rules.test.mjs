/* Fault controls for the Leaf-internal JS/TS design-system rules in `.config/eslint-js-rules.mjs`. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import {
  effectComponentHardeningRule,
  effectPurityRule,
  kernelSelectorBoundariesJsRule,
  motionPlaysRule,
  noGetAnimationsMutationRule,
  noTsSuppressionRule,
  noUnsafeCastRule,
  pressRoleRule,
} from "../../.config/eslint-js-rules.mjs";
import { ruleReports } from "./lint-rule.mjs";

const file = (rel) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const runtimeFile = file("browser/runtime/probe.js");
const pkgFile = file("packages/example/widgets/lf-example.js");
const pkgTsFile = file("packages/example/widgets/lf-example.ts");

test("press-role admits dressed presses and refuses undressed templates, DOM buttons and Effect UI views", () => {
  const dressed = `
    { offerActionElement(document.createElement("button"), "symbol"); }
    { const button = document.createElement("button"); offerActionElement(button, "word", "lf-x"); }
    { html\`<button class=\${\`\${actionClass("word", "lf-x")} lf-ui\`}>\`; }
    { selectableAttributes("button", "lf-x", "row"); }
    { selectableAttributes("tab", "own-face"); }
    { const ok = h.button.attrs(pressAttributes("word", "lf-go")).children("Go"); }
    { const branched = (flag ? h.button.onMount(x) : h.button).attrs(pressAttributes("inline")); }
    { const M = Mount.make("M", {}, (btn) => { offerActionElement(btn, "symbol"); }); const mounted = h.button.onMount(M()); }
    { const mouse = event.button === 0; }
    { const typedFirst = h.button.disabled(busy).attrs(pressAttributes("word", "lf-go")).children("Go"); }
    { const roleAfterTyped = h.div.attrs(pressAttributes("word", "lf-go")).hidden(false).attr("role", "button"); }
    { ref.button.addEventListener("click", go); }
    { const part = dialog.trigger(h.button).children("Help"); }
    { const facedPart = dialog.trigger(h.button).class(actionClass("word", "lf-x")); }
  `;
  assert.deepEqual(ruleReports(pressRoleRule, dressed, { filename: pkgFile }), []);

  for (const undressed of [
    `{ document.createElement ("button"); }`,
    `{ html\`<div role = "button" class="lf-grip">\`; }`,
    `{ html\`<div role=\${"button"} class="lf-grip">\`; }`,
    `{ html\`<button class="own-face">\`; }`,
    `{ offer("button", "own-face"); }`,
    `{ const grip = offer("span", "lf-grip"); grip.setAttribute("role", "button"); }`,
    `{ let button = document.createElement("button"); offerActionElement(button, "word", "lf-old"); button = document.createElement("button"); }`,
    `{ selectableAttributes("button", "own-face"); }`,
    `{ const bare = h.button.class("lf-raw").children("Go"); }`,
    `{ const typedBare = x.button.disabled(busy).class("lf-raw").children("Go"); }`,
    `{ const bareRole = h.div.attr("role", "button").children("Go"); }`,
    `{ const bareChild = h.div.children(h.button); }`,
    `{ const bareShort = h.div(h.button.class("lf-raw")); }`,
    `{ const tipped = withTip(h.button.class("lf-raw").children("Go")); }`,
    `{ const maybe = Option.some(h.button.class("lf-raw")); }`,
  ]) {
    assert.ok(
      ruleReports(pressRoleRule, undressed, { filename: pkgFile }).length >= 1,
      undressed,
    );
  }
});

test("kernel-selector-boundaries refuses package tags and coined classes in DOM queries", () => {
  assert.deepEqual(
    ruleReports(
      kernelSelectorBoundariesJsRule,
      'document.querySelector(".lf-tag.warn"); el.closest("svg.lf-drawing .box");',
      { filename: runtimeFile },
    ),
    [],
  );
  assert.equal(
    ruleReports(kernelSelectorBoundariesJsRule, 'document.querySelector("lf-toc");', {
      filename: runtimeFile,
    }).length,
    1,
  );
  assert.equal(
    ruleReports(kernelSelectorBoundariesJsRule, 'el.closest(".button");', {
      filename: runtimeFile,
    }).length,
    1,
  );
});

test("motion-plays keeps prefers-reduced-motion in dom/motion.ts", () => {
  assert.deepEqual(
    ruleReports(motionPlaysRule, "function f() { if (!motionPlays()) return; }", {
      filename: runtimeFile,
    }),
    [],
  );
  assert.deepEqual(
    ruleReports(
      motionPlaysRule,
      'const p = matchMedia("(prefers-reduced-motion: reduce)");',
      { filename: file("browser/runtime/dom/motion.js") },
    ),
    [],
  );
  assert.equal(
    ruleReports(
      motionPlaysRule,
      'matchMedia("(prefers-reduced-motion: reduce)").matches;',
      { filename: runtimeFile },
    ).length,
    1,
  );
});

test("no-ts-suppression refuses @ts-ignore, @ts-nocheck, and @ts-expect-error directives", () => {
  assert.deepEqual(
    ruleReports(
      noTsSuppressionRule,
      "// Normal comment explaining a type.\nconst x = 1;",
      {
        filename: pkgTsFile,
      },
    ),
    [],
  );
  for (const suppressed of [
    "// @ts-ignore\nconst x = 1;",
    "/* @ts-nocheck */\nconst x = 1;",
    "// @ts-expect-error bad\nconst x = 1;",
  ]) {
    assert.equal(
      ruleReports(noTsSuppressionRule, suppressed, { filename: pkgTsFile }).length,
      1,
      suppressed,
    );
  }
});

test("no-unsafe-cast bans as any everywhere and double casts outside allowDoubleCast", () => {
  assert.deepEqual(
    ruleReports(
      noUnsafeCastRule,
      'const x = "ok" as const; const el = node as HTMLElement;',
      {
        filename: pkgTsFile,
      },
    ),
    [],
  );
  assert.equal(
    ruleReports(noUnsafeCastRule, "const x = value as any;", {
      filename: pkgTsFile,
    }).length,
    1,
  );
  assert.equal(
    ruleReports(noUnsafeCastRule, "const x = value as unknown as HTMLElement;", {
      filename: pkgTsFile,
    }).length,
    1,
  );
  assert.deepEqual(
    ruleReports(noUnsafeCastRule, "const x = value as unknown as HTMLElement;", {
      filename: pkgTsFile,
      options: [{ allowDoubleCast: ["packages/example/widgets/lf-example.js"] }],
    }),
    [],
  );
  assert.deepEqual(
    ruleReports(noUnsafeCastRule, "const x = value as unknown as HTMLElement;", {
      filename: pkgTsFile,
      options: [{ allowDoubleCast: true }],
    }),
    [],
  );
  assert.equal(
    ruleReports(noUnsafeCastRule, "const x = value as any;", {
      filename: pkgTsFile,
      options: [{ allowDoubleCast: true }],
    }).length,
    1,
  );
});

test("repo ESLint flat config refuses double casts in in_page/browser/packages while banning as any across all TS", async () => {
  const eslint = new ESLint({
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    overrideConfigFile: ".config/eslint.config.mjs",
  });
  const castErrors = async (filePath, code) => {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.filter(
      ({ ruleId }) => ruleId === "architecture/no-unsafe-cast",
    );
  };
  const doubleCast = "export const x = (v: number) => v as unknown as HTMLElement;";
  const anyCast = "export const x = (v: number) => v as any;";

  for (const strictFile of [
    "tests/in_page/zz.ts",
    "dev/in_page/zz.ts",
    "tests/fixtures/widgets/zz.ts",
    "tests/fixtures/packages/example/widgets/zz.ts",
    "browser/runtime/records/zz.ts",
    "packages/example/widgets/zz.ts",
  ]) {
    assert.equal((await castErrors(strictFile, doubleCast)).length, 1, strictFile);
    assert.equal((await castErrors(strictFile, anyCast)).length, 1, strictFile);
  }
  for (const nonBrowserFile of [
    "server/zz.ts",
    "dev/ts/zz.ts",
    "tests/e2e/browser/zz.spec.ts",
    "worker/src/zz.ts",
  ]) {
    assert.equal(
      (await castErrors(nonBrowserFile, doubleCast)).length,
      0,
      nonBrowserFile,
    );
    assert.equal((await castErrors(nonBrowserFile, anyCast)).length, 1, nonBrowserFile);
  }
});

test("effect-component-hardening admits the guides' update forms and bans throw and casts in pure phases", () => {
  const valid = `
    const Good = Html.component({ name: "Good" }).make({
      init: () => ({ mode: "idle" as const }),
      update: { Clicked: ($) => $.evolve({ mode: "done" as const }) },
      view: (h) => h.div.children("ok"),
      subscriptions: () => [Subscription.make("S", [], () => { throw new Error("deferred"); })],
    });
    const Forward = Html.component({ name: "Forward" }).make({
      init: () => null,
      update: ($, message) => $.emit(message),
      view: (h) => h.div,
    });
    const Quiet = Html.component({ name: "Quiet" }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => h.div,
    });
    const Matched = Html.component({ name: "Matched" }).make({
      init: () => null,
      update: ($, message) => Msg.match(message, { Opened: () => $.model, Closed: () => $.model }),
      view: (h) => h.div,
    });
    const Filtered = Html.component({ name: "Filtered" }).make({
      init: () => null,
      update: ($, message) =>
        message._tag === "Blurred" && $.reads.tips.open !== message.id ? $.model : $.send(Tips, message),
      view: (h) => h.div,
    });
  `;
  assert.deepEqual(
    ruleReports(effectComponentHardeningRule, valid, { filename: pkgTsFile }),
    [],
  );

  for (const invalid of [
    `Html.component({ name: "Throws" }).make({ init: () => { throw new Error("boom"); }, update: {}, view: (h) => h.div });`,
    `Html.component({ name: "Casts" }).make({ init: () => null, update: { A: ($) => { const x = $.props.el as Element; return $; } }, view: (h) => h.div });`,
  ]) {
    assert.equal(
      ruleReports(effectComponentHardeningRule, invalid, { filename: pkgTsFile })
        .length,
      1,
      invalid,
    );
  }
});

test("effect-purity bans host I/O and Effect.run* escapes in pure phases and eager boundary args", () => {
  // Mirror eslint.config.mjs, where browserGlobals populates the global scope.
  const globals = {
    document: "readonly",
    window: "readonly",
    fetch: "readonly",
    localStorage: "readonly",
  };
  const valid = `
    const Cmd = Command.make("C", { args: {} }, () => Effect.sync(() => document.title));
    const Mnt = Mount.make("M", { args: {} }, (el) => Effect.sync(() => window.scrollY));
    const Comp = Html.component({ name: "Clean" }).make({
      init: () => { const window = 1; return { window }; },
      update: { Go: ($) => $.run(Cmd.make({})) },
      view: (h) => h.div.onMount(Mnt({})),
      subscriptions: () => [Subscription.make("Sub", [], () => Stream.fromEventListener(window, "resize"))],
    });
  `;
  assert.deepEqual(
    ruleReports(effectPurityRule, valid, { filename: pkgTsFile, globals }),
    [],
  );

  for (const impure of [
    `Html.component({ name: "Io" }).make({ init: () => ({ t: Date.now() }), update: {}, view: (h) => h.div });`,
    `Html.component({ name: "Dom" }).make({ init: () => null, update: { A: ($) => { void document.body; return $; } }, view: (h) => h.div });`,
    `Html.component({ name: "Win" }).make({ init: () => null, update: { A: ($) => { void window.scrollY; return $; } }, view: (h) => h.div });`,
    `Html.component({ name: "Run" }).make({ init: () => null, update: { A: ($) => { Effect.runSync(eff); return $; } }, view: (h) => h.div });`,
    `Command.make("Bad", { args: {} }, () => { Effect.runPromise(eff); return Effect.void; });`,
    `Subscription.make("Eager", [fetch("/api")], () => Stream.empty);`,
    `Layer.succeed(Tag, { now: performance.now() });`,
    // Only a lazy `.prop` callback runs outside the phase; a value is read in it.
    `Html.component({ name: "Prop" }).make({ init: () => null, update: {}, view: (h) => h.div.prop("title", document.title) });`,
  ]) {
    assert.equal(
      ruleReports(effectPurityRule, impure, { filename: pkgTsFile, globals }).length,
      1,
      impure,
    );
  }
});

test("effect-purity follows a pure phase into the module's functions it calls", () => {
  const globals = { document: "readonly", window: "readonly" };
  const reports = (code) =>
    ruleReports(effectPurityRule, code, { filename: pkgTsFile, globals });

  // A view that hands off to a helper of the module is held to the view's purity, an
  // event handler's closure in the helper included, through a chain of helpers and a
  // helper an array method calls at once.
  for (const [code, through] of [
    [
      `const draw = (h, model) => h.div.attr("data-focus", document.hasFocus() ? "" : undefined);
       Html.component({ name: "Helper" }).make({ init: () => null, update: {}, view: (h, model) => draw(h, model) });`,
      "`draw`",
    ],
    [
      `function focusMark() { return document.hasFocus(); }
       function draw(h) { return h.div.attr("data-focus", focusMark() ? "" : undefined); }
       Html.component({ name: "Chain" }).make({ init: () => null, update: {}, view: (h) => draw(h) });`,
      "`draw` → `focusMark`",
    ],
    [
      `const draw = (h) => h.div.on("focusout", () => Msg.Left({ on: document.hasFocus() ? "page" : "away" }));
       Html.component({ name: "Handler" }).make({ init: () => null, update: {}, view: (h) => draw(h) });`,
      "`draw`",
    ],
    [
      `const row = (item) => item + window.scrollY;
       Html.component({ name: "Rows" }).make({ init: () => null, update: {}, view: (h) => h.div(h.props.items.map(row)) });`,
      "`row`",
    ],
  ]) {
    const found = reports(code);
    assert.equal(found.length, 1, code);
    assert.ok(found[0].includes(`through ${through}`), found[0]);
  }

  // A helper the phase reaches only inside a Command, a Mount or a Subscription's stream
  // runs at effect time, and one the module imports is another module's concern.
  assert.deepEqual(
    reports(`
      const read = () => document.title;
      const Cmd = Command.make("C", { args: {} }, () => Effect.sync(() => read()));
      const Mnt = Mount.make("M", { args: {} }, () => Effect.sync(() => read()));
      const load = (path) =>
        Subscription.make(path, Stream.fromEffect(Effect.tryPromise({ try: () => read(), catch: (e) => e })));
      import { drawn } from "./elsewhere.js";
      Html.component({ name: "Deferred" }).make({
        init: () => null,
        update: { Go: ($) => $.run(Cmd.make({})) },
        subscriptions: () => [load("a")],
        view: (h) => h.div.onMount(Mnt({})).children(drawn(h)),
      });
    `),
    [],
  );

  // A component built inside a boundary's arguments still runs its phases as pure
  // phases, so the boundary around it defers none of them.
  assert.equal(
    reports(`
      const L = Layer.succeed(Tag, Html.component({ name: "P" }).make({ init: () => null, update: {}, view: (h) => h.div(document.title) }));
      const M = Mount.make("M", { args: {} }, () => Effect.sync(() => Html.component({ name: "P" }).make({ init: () => null, update: {}, view: (h) => h.div(document.title) })));
    `).length,
    2,
  );
  assert.equal(
    ruleReports(
      effectComponentHardeningRule,
      `const L = Layer.succeed(Tag, Html.component({ name: "P" }).make({ init: () => { throw new Error("no"); }, update: {}, view: (h) => h.div() }));`,
      { filename: pkgTsFile, globals },
    ).length,
    1,
  );

  // A phase given a module function by name, or an update handler given one, is that
  // function's code.
  for (const [code, through] of [
    [
      `const draw = (h) => h.div(document.title);
       Html.component({ name: "P" }).make({ init: () => null, update: {}, view: draw });`,
      "draw",
    ],
    [
      `function go($) { void document.body; return $; }
       Html.component({ name: "P" }).make({ init: () => null, update: { Go: go }, view: (h) => h.div() });`,
      "go",
    ],
  ]) {
    const found = reports(code);
    assert.equal(found.length, 1, code);
    assert.ok(found[0].includes(`through \`${through}\``), found[0]);
  }

  // A helper called for a `.prop` value runs in the phase.
  assert.equal(
    reports(`
      const label = () => document.title;
      Html.component({ name: "Labels" }).make({ init: () => null, update: {}, view: (h) => h.div.prop("title", label()) });
    `).length,
    1,
  );

  // A phase may build a detached built-in element to ask the platform a question, as a
  // value's sanitization; a custom element's constructor can do anything, and an image
  // or a media element fetches its source while detached.
  assert.deepEqual(
    reports(`
      const sanitized = (value) => { const input = document.createElement("input"); input.value = value; return input.value; };
      Html.component({ name: "Asks" }).make({ init: () => sanitized("1"), update: {}, view: (h, m) => h.div(m) });
    `),
    [],
  );
  for (const tag of ['"lf-example"', "tag", '"img"', '"video"'])
    assert.equal(
      reports(`
        const tag = "p";
        const build = () => document.createElement(${tag});
        Html.component({ name: "Builds" }).make({ init: () => build(), update: {}, view: (h) => h.div() });
      `).length,
      1,
      tag,
    );

  // Recursion, direct and mutual, ends: each helper is read once.
  const recursive = reports(`
    function a(n) { return n ? b(n - 1) : document.title; }
    function b(n) { return a(n); }
    function self(n) { return n ? self(n - 1) : 0; }
    Html.component({ name: "Loop" }).make({ init: () => null, update: {}, view: (h) => h.div(a(3), self(2)) });
  `);
  assert.equal(recursive.length, 1);
});

test("no-get-animations-mutation allows read-only getAnimations and tracked handles while refusing playback mutations on getAnimations", () => {
  const allowed = `
    const own = motion(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 100 });
    own?.cancel();
    own?.finish();
    const running = el.getAnimations().some((a) => a.playState === "running");
    const fade = el.hidden ? null : el.getAnimations().find((a) => a.transitionProperty === "opacity");
    fade?.finished.then(done, done);
    const list = el.getAnimations({ subtree: true });
    for (const { finished } of list) finished.then(done);
    {
      const a = el.getAnimations()[0];
      {
        const a = foldBlock(el, 0, 10);
        a?.cancel();
      }
      void a;
    }
    el.getAnimations().forEach(() => own?.cancel());
  `;
  assert.deepEqual(
    ruleReports(noGetAnimationsMutationRule, allowed, { filename: pkgFile }),
    [],
  );
  assert.deepEqual(
    ruleReports(noGetAnimationsMutationRule, allowed, { filename: pkgTsFile }),
    [],
  );

  for (const invalid of [
    `for (const a of el.getAnimations()) a.cancel();`,
    `for (const a of el.getAnimations({ subtree: true }) ?? []) a.finish();`,
    `el.getAnimations().forEach((a) => a.cancel());`,
    `el.getAnimations().map((a) => a.pause());`,
    `el.getAnimations().filter((a) => a.playState === "running").forEach((a) => a.reverse());`,
    `const anims = el.getAnimations(); for (const anim of anims) anim.cancel();`,
    `const anims = el.getAnimations(); for (let i = 0; i < anims.length; i++) anims[i].updatePlaybackRate(2);`,
    `const fade = el.hidden ? null : el.getAnimations().find((a) => a.playState === "running"); fade?.cancel();`,
    `const [first] = el.getAnimations(); first?.play();`,
    `el.getAnimations()[0]?.finish();`,
  ]) {
    assert.equal(
      ruleReports(noGetAnimationsMutationRule, invalid, { filename: pkgFile }).length,
      1,
      invalid,
    );
    assert.equal(
      ruleReports(noGetAnimationsMutationRule, invalid, { filename: pkgTsFile }).length,
      1,
      `ts: ${invalid}`,
    );
  }
  assert.equal(
    ruleReports(
      noGetAnimationsMutationRule,
      `el.getAnimations().forEach((a: Animation) => (a as Animation)?.cancel());`,
      { filename: pkgTsFile },
    ).length,
    1,
  );
});
