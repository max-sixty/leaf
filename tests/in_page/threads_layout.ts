/* What tests/e2e/browser/threads/layout.spec.ts does inside the page. */
import { AtomRegistry, Effect, Scope } from "/vendor/effect-ui.js";
import {
  floatingPlacement,
  floatingUi,
} from "/runtime/annotations/annotation-overlay/check-api.js";
import {
  chromeSharedClasses,
  chromeSheet,
  documentRuntime,
} from "/runtime/check-api.js";

// The classes a selector reaches an element by: one named only in `:not()` exempts its
// wearer instead.
const classesIn = (selector: string) =>
  [
    ...selector
      .replace(/:not\((?:[^()]|\([^()]*\))*\)/g, "")
      .matchAll(/\.([A-Za-z0-9_-]+)/g),
  ].flatMap(([, name]) => (name ? [name] : []));

// The classes `rules` reach by, those in the chrome's private block apart into `scoped`
// where given, and every other into `into`.
function collect(rules: CSSRuleList, into: Set<string>, scoped?: Set<string>): void {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule && rule.selectorText === ":where(.lf-chrome)") {
      if (scoped) collect(rule.cssRules, scoped, scoped);
    } else if (rule instanceof CSSStyleRule)
      for (const name of classesIn(rule.selectorText)) into.add(name);
    else if (rule instanceof CSSGroupingRule) collect(rule.cssRules, into, scoped);
  }
}

const computed = (element: Element) => {
  const style = getComputedStyle(element);
  return Object.fromEntries(
    [...style].map((name) => [name, style.getPropertyValue(name)]),
  );
};

/** What the chrome sheet's rules reach of an element in the page `#s` holds
 *  (base/stylesheets.ts, `chromeSheet`): the classes its rules outside its private
 *  block reach by (`unscoped`, less `lf-chrome`), those it declares shared, the private
 *  classes a probe beside an unclassed twin wears where no other sheet names them, each
 *  computed property in which the two differ, and the `user-select` of a message body's
 *  authored copy beside the twin's. */
export function coinedClassReach(): {
  unscoped: string[];
  declared: string[];
  worn: string[];
  moved: string[];
  bodySelection: string;
  plainSelection: string;
} {
  const section = document.getElementById("s");
  if (!section) throw new Error("no #s on the page");
  const scoped = new Set<string>();
  const unscoped = new Set<string>();
  const themed = new Set<string>();
  collect(chromeSheet.cssRules, unscoped, scoped);
  unscoped.delete("lf-chrome");
  for (const other of [...document.styleSheets, ...document.adoptedStyleSheets])
    if (other !== chromeSheet) collect(other.cssRules, themed);
  const worn = [...scoped].filter(
    (name) => !chromeSharedClasses.includes(name) && !themed.has(name),
  );
  const probe = document.createElement("div");
  const plain = document.createElement("div");
  probe.className = worn.join(" ");
  probe.textContent = plain.textContent = "probe";
  // A block after both, so neither twin stands at the section's edge, where the theme
  // trims a margin whichever classes it wears.
  const after = document.createElement("p");
  after.textContent = "after";
  section.append(plain, probe, after);
  const [a, b] = [computed(probe), computed(plain)];
  const body = document.createElement("div");
  body.className = "lf-msg-body";
  body.textContent = "Authored thread words";
  section.append(body);
  return {
    unscoped: [...unscoped],
    declared: [...chromeSharedClasses],
    worn,
    moved: Object.keys(a).filter((name) => a[name] !== b[name]),
    bodySelection: getComputedStyle(body).userSelect,
    plainSelection: getComputedStyle(plain).userSelect,
  };
}

/** With the document zoomed by 1.25, stand a 100 by 50 box at the top end of a 20 pixel
 *  reference through the overlay's placement (annotation-overlay/floating.ts,
 *  `floatingPlacement`), shifted to stay within the window less 8 pixels, for each
 *  holder transform and border, reference spot and box zoom: where the box's right and
 *  foot stand, beside the reference's right, kept within that room, and its top. */
export async function zoomedPlacements(): Promise<
  {
    transform: string;
    border: number;
    left: number;
    zoom: number;
    right: number;
    bottom: number;
    targetRight: number;
    targetTop: number;
  }[]
> {
  document.documentElement.style.zoom = "1.25";
  // The placement writes the box's own `position`, over the sheet's.
  const fixed = document.createElement("style");
  fixed.textContent = "@scope { :scope { position: fixed } }";
  const { computePosition, shift } = floatingUi;
  const readings = [];
  for (const [transform, border] of [
    ["none", 0],
    ["scale(1.2,0.8)", 0],
    ["scale(1.2,0.8)", 8],
  ] as const) {
    const holder = document.createElement("div");
    holder.style.cssText =
      "position:fixed;left:10px;top:20px;width:500px;height:600px;" +
      `transform:${transform};transform-origin:0 0;border:${border}px solid transparent`;
    document.body.append(holder);
    for (const left of [200, 440]) {
      const reference = document.createElement("div");
      reference.style.cssText = `position:fixed;left:${left}px;top:200px;width:20px;height:20px`;
      holder.append(reference);
      for (const zoom of [1, 1.2]) {
        const floating = document.createElement("div");
        floating.style.cssText = `width:100px;height:50px;zoom:${zoom}`;
        floating.append(fixed.cloneNode(true));
        holder.append(floating);
        const driver = Effect.runSync(
          floatingPlacement({ floating, update() {} }).pipe(
            Scope.provide(Scope.makeUnsafe()),
            Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
          ),
        );
        const answer = await Effect.runPromise(
          driver.position(
            computePosition,
            reference,
            {
              placement: "top-end",
              middleware: [
                shift({
                  boundary: [],
                  rootBoundary: new DOMRect(8, 8, 589, 882),
                  padding: 0,
                }),
              ],
            },
            () => "window",
            reference,
          ),
        );
        driver.stand(answer);
        await new Promise(requestAnimationFrame);
        const target = reference.getBoundingClientRect();
        const actual = floating.getBoundingClientRect();
        readings.push({
          transform,
          border,
          left,
          zoom,
          right: actual.right,
          bottom: actual.bottom,
          targetRight: Math.min(target.right, 597),
          targetTop: target.top,
        });
        driver.stop();
        floating.remove();
      }
      reference.remove();
    }
    holder.remove();
  }
  return readings;
}
