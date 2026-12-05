/* Fault controls for the JS/TS design-system rules in `.config/eslint-js-rules.mjs`. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  controlsByRoleRule,
  effectComponentHardeningRule,
  effectPurityRule,
  kernelSelectorBoundariesJsRule,
  layoutStyleIsolationJsRule,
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
    { selectableOffer("button", "lf-x", undefined, "row"); }
    { selectableOffer("tab", "own-face"); }
    { const ok = h.button.attrs(pressAttributes("word", "lf-go")).children("Go"); }
    { const branched = (flag ? h.button.onMount(x) : h.button).attrs(pressAttributes("inline")); }
    { const M = Mount.make("M", {}, (btn) => { offerActionElement(btn, "symbol"); }); const mounted = h.button.onMount(M()); }
    { const mouse = event.button === 0; }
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
    `{ selectableOffer("button", "own-face"); }`,
    `{ const bare = h.button.class("lf-raw").children("Go"); }`,
    `{ const bareRole = h.div.attr("role", "button").children("Go"); }`,
  ]) {
    assert.ok(
      ruleReports(pressRoleRule, undressed, { filename: pkgFile }).length >= 1,
      undressed,
    );
  }
});

test("controls-by-role refuses spelling ACTION_FACES classes outside control-faces.js", () => {
  assert.equal(
    ruleReports(controlsByRoleRule, 'const cls = "lf-icon-action";', {
      filename: pkgFile,
    }).length,
    1,
  );
  assert.deepEqual(
    ruleReports(controlsByRoleRule, 'const cls = "lf-custom-box";', {
      filename: pkgFile,
    }),
    [],
  );
  assert.equal(
    ruleReports(
      controlsByRoleRule,
      '/* Roles:\n   - `word`: words */\nconst ACTION_FACES = { symbol: "lf-icon-action" };\n',
      { filename: file("browser/runtime/lib/control-faces.js") },
    ).length,
    1,
  );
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

test("layout-style-isolation refuses Layout and density classes outside their owners", () => {
  assert.equal(
    ruleReports(layoutStyleIsolationJsRule, 'el.closest(".layout-column");', {
      filename: pkgFile,
    }).length,
    1,
  );
  assert.deepEqual(
    ruleReports(layoutStyleIsolationJsRule, 'el.closest(".layout-column");', {
      filename: file("browser/runtime/annotations/annotation-overlay/margin-layout.js"),
    }),
    [],
  );
});

test("motion-plays keeps prefers-reduced-motion in dom/motion.ts and routes gates through motionPlays()", () => {
  assert.deepEqual(
    ruleReports(motionPlaysRule, "function f() { if (!motionPlays()) return; }", {
      filename: runtimeFile,
    }),
    [],
  );
  assert.deepEqual(
    ruleReports(
      motionPlaysRule,
      'const p = matchMedia("(prefers-reduced-motion: reduce)"); const r = reducedMotion();',
      { filename: file("browser/runtime/dom/motion.js") },
    ),
    [],
  );
  assert.deepEqual(
    ruleReports(motionPlaysRule, "const state = { reduced_motion: reducedMotion() };", {
      filename: file("browser/runtime/panel/user-view.js"),
    }),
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
  assert.equal(
    ruleReports(motionPlaysRule, "function f() { if (reducedMotion()) return; }", {
      filename: runtimeFile,
    }).length,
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
});

test("effect-component-hardening enforces tag-map updates and bans throw and casts in pure phases", () => {
  const valid = `
    const Good = Html.component({ name: "Good" }).make({
      init: () => ({ mode: "idle" as const }),
      update: { Clicked: ($) => $.evolve({ mode: "done" as const }) },
      view: (h) => h.div.prop("lfPreview", () => el as Element).children("ok"),
      subscriptions: () => [Subscription.make("S", [], () => { throw new Error("deferred"); })],
    });
    const Forward = Html.component({ name: "Forward" }).make({
      init: () => null,
      update: ($, message) => $.emit(message),
      view: (h) => h.div,
    });
  `;
  assert.deepEqual(
    ruleReports(effectComponentHardeningRule, valid, { filename: pkgTsFile }),
    [],
  );

  for (const invalid of [
    `Html.component({ name: "Fn" }).make({ init: () => null, update: ($, m) => m._tag === "A" ? $ : $.model, view: (h) => h.div });`,
    `Html.component({ name: "Spread" }).make({ init: () => null, update: { ...handlers, A: ($) => $ }, view: (h) => h.div });`,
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
      view: (h) => h.div.prop("lfPreview", () => ({ title: document.title })).onMount(Mnt({})),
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
  ]) {
    assert.equal(
      ruleReports(effectPurityRule, impure, { filename: pkgTsFile, globals }).length,
      1,
      impure,
    );
  }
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
