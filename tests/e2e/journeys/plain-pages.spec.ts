/** A page written as an ordinary web page is drawn as its author wrote it (`SOUL.md`,
 *  "Primitives, not a template").
 *
 *  Each page in `tests/fixtures/plain/` is written as for the open web, shows a pattern
 *  the others don't, and holds its content in one `main`. None takes a theme, since each
 *  brings its own design, so what this compares is Leaf's core sheet and runtime. A new
 *  ordinary pattern gets a page of its own there, as small as shows it.
 *
 *  Each is drawn twice, from its own files and as a Leaf page. A property is the
 *  author's on an element where an author rule or the element's own style declares it,
 *  or, for an inherited one, where the nearest ancestor that declares it does so in an
 *  author rule. On those the two drawings compute the same. A default that shows through
 *  where the author said nothing is Leaf's to offer and isn't compared. Beyond the
 *  properties, every box in `body` keeps its size, a positioned box stands where it did
 *  at rest and scrolled, the ground past the body's end keeps its background, the root
 *  keeps its colour scheme, and Leaf neither drops nor adds an element of the page's.
 *
 *  A finding is a fault of Leaf's, never of the page. */
import fs from "node:fs";
import path from "node:path";
import type { CDPSession, Page } from "playwright/test";
import { openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { execLeaf } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { oneFrame, rendered, waitUntilReady } from "../harness/waits.ts";

const PLAIN = path.join(REPO_ROOT, "tests", "fixtures", "plain");
const VIEWPORT = { width: 1200, height: 900 };
const MEDIA = [
  { colorScheme: "light", reducedMotion: "no-preference" },
  { colorScheme: "dark", reducedMotion: "reduce" },
] as const;
const SCROLL_BY = 400;
const SIDES = ["top", "right", "bottom", "left"];

// The longhands that make a page's look. Animations drive opacity, transforms and
// background positions, so those are left out, and the animation properties say whether
// the author's motion runs.
const INHERITED = new Set(
  (
    "color color-scheme accent-color font-family font-size font-weight font-style " +
    "line-height letter-spacing text-transform text-align font-variant-numeric " +
    "font-feature-settings white-space list-style-type"
  ).split(" "),
);
const COMPARED = new Set([
  ...INHERITED,
  ...(
    "background-color background-image box-shadow text-decoration-line row-gap column-gap " +
    "display grid-template-columns grid-template-rows grid-auto-flow grid-auto-columns " +
    "grid-column-start grid-column-end grid-row-start grid-row-end flex-direction flex-wrap " +
    "flex-grow flex-shrink flex-basis justify-content justify-items align-items " +
    "align-content align-self position z-index width height min-width min-height max-width " +
    "max-height box-sizing overflow-x overflow-y animation-name animation-duration " +
    "animation-iteration-count transition-property transition-duration"
  ).split(" "),
  ...SIDES.flatMap((side) => [
    side,
    `margin-${side}`,
    `padding-${side}`,
    ...["width", "style", "color"].map((part) => `border-${side}-${part}`),
  ]),
  ...["top-left", "top-right", "bottom-left", "bottom-right"].map(
    (corner) => `border-${corner}-radius`,
  ),
]);

type Rect = readonly [x: number, y: number, width: number, height: number];
interface Drawn {
  readonly key: string;
  readonly style: Readonly<Record<string, string>>;
  readonly rect: Rect;
}
interface Reading {
  readonly elements: readonly Drawn[];
  readonly ground: string;
  readonly short: boolean;
}

/** Read every element the page wrote or its scripts built, keyed by its path from `main`
 *  among the page's own siblings, and mark each in document order. Animations are held at
 *  their start and boxes measured untransformed, so a reading is the same whenever it is
 *  taken. */
function read({ props, within }: { props: string[]; within: string | null }): Reading {
  const main = document.querySelector("body > main")!;
  const { documentElement: html, body } = document;
  const own = (el: Element) =>
    !el.closest(".lf-ui, [data-lf-gen]") &&
    !el.localName.startsWith("lf-") &&
    !["script", "style", "template"].includes(el.localName) &&
    !el.parentElement!.closest("svg");
  const key = (el: Element): string => {
    if (el === html || el === body || el === main) return el.localName;
    const parent = el.parentElement!;
    const alike = [...parent.children].filter(
      (sibling) => sibling.localName === el.localName && own(sibling),
    );
    return `${key(parent)} > ${el.localName}:${alike.indexOf(el)}`;
  };
  for (const animation of document.getAnimations()) {
    if (animation instanceof CSSTransition) animation.finish();
    else {
      animation.pause();
      animation.currentTime = 0;
    }
  }
  const elements = within
    ? [...main.querySelectorAll(within)].flatMap((root) => [
        root,
        ...[...root.querySelectorAll("*")].filter(own),
      ])
    : [html, body, main, ...[...main.querySelectorAll("*")].filter(own)];
  for (const el of document.querySelectorAll("[data-plain-read]"))
    el.removeAttribute("data-plain-read");
  for (const el of elements) el.setAttribute("data-plain-read", "");

  const [canvasOf, bodyStyle] = [getComputedStyle(html), getComputedStyle(body)];
  const paints = (style: CSSStyleDeclaration) =>
    style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.backgroundImage !== "none";
  const propagates =
    bodyStyle.containerType === "normal" && bodyStyle.contain === "none";
  const canvas = paints(canvasOf) || !propagates ? canvasOf : bodyStyle;
  const box = body.getBoundingClientRect();
  const short =
    box.top > 0.5 ||
    box.left > 0.5 ||
    box.right < innerWidth - 0.5 ||
    box.bottom < innerHeight - 0.5;
  // Where the body fills the window, a body that paints shows there, not the canvas.
  const ground = short || !paints(bodyStyle) ? canvas : bodyStyle;
  const styles = elements.map((el) => {
    const style = getComputedStyle(el);
    return Object.fromEntries(
      props.map((prop) => [prop, style.getPropertyValue(prop)]),
    );
  });
  const reading = {
    ground: `${ground.backgroundColor} ${ground.backgroundImage}`,
    short,
  };
  const untransformed = new CSSStyleSheet();
  untransformed.replaceSync(
    "* { transform: none !important; translate: none !important; rotate: none !important; scale: none !important; }",
  );
  document.adoptedStyleSheets.push(untransformed);
  const rects = elements.map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height].map(Math.round) as unknown as Rect;
  });
  document.adoptedStyleSheets.pop();
  return {
    ...reading,
    elements: elements.map((el, i) => ({
      key: key(el),
      style: styles[i]!,
      rect: rects[i]!,
    })),
  };
}

type Matched = Awaited<ReturnType<typeof matchedStyles>>;
const matchedStyles = (cdp: CDPSession, nodeId: number) =>
  cdp.send("CSS.getMatchedStylesForNode", { nodeId });

/** What the author's rules and the browser's own declare in one element's matched
 *  styles. An author's `all` declares every property that doesn't inherit. */
function declaredIn({
  matchedCSSRules = [],
  inlineStyle,
}: Pick<Matched, "matchedCSSRules" | "inlineStyle">) {
  const author = new Set<string>();
  const agent = new Set<string>();
  const add = (to: Set<string>, style: NonNullable<typeof inlineStyle>) => {
    for (const { name, disabled, parsedOk } of style.cssProperties)
      if (!disabled && parsedOk !== false) to.add(name);
  };
  for (const { rule } of matchedCSSRules) {
    if (rule.origin === "regular") add(author, rule.style);
    if (rule.origin === "user-agent") add(agent, rule.style);
  }
  if (inlineStyle) add(author, inlineStyle);
  return { author, agent, all: author.has("all") };
}

/** For each element the last `read` marked, the compared properties the author decides
 *  there. */
async function authored(cdp: CDPSession): Promise<ReadonlySet<string>[]> {
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
    nodeId: root.nodeId,
    selector: "[data-plain-read]",
  });
  const matched = await Promise.all(nodeIds.map((id) => matchedStyles(cdp, id)));
  return matched.map((styles) => {
    const { author, agent, all } = declaredIn(styles);
    const decided = new Set(
      [...COMPARED].filter((prop) => author.has(prop) || (all && !INHERITED.has(prop))),
    );
    let open = [...INHERITED].filter(
      (prop) => !author.has(prop) && (all || !agent.has(prop)),
    );
    for (const ancestor of styles.inherited ?? []) {
      const above = declaredIn(ancestor);
      for (const prop of open) if (above.author.has(prop)) decided.add(prop);
      open = open.filter(
        (prop) => !above.author.has(prop) && (above.all || !above.agent.has(prop)),
      );
    }
    return decided;
  });
}

/** Draw `page` in each medium, scrolled, and with its dialogs open, and `take` each. */
async function eachReading(
  page: Page,
  settle: (page: Page) => Promise<unknown>,
  take: (label: string, reading: Reading) => Promise<void> | void,
) {
  const reading = async (label: string, within: string | null = null) => {
    await settle(page);
    await take(label, await page.evaluate(read, { props: [...COMPARED], within }));
  };
  for (const medium of [...MEDIA].reverse()) {
    await page.emulateMedia(medium);
    await reading(medium.colorScheme);
  }
  await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), SCROLL_BY);
  await reading("scrolled");
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  const dialogs = page.locator("body > main dialog");
  if ((await dialogs.count()) === 0) return;
  await dialogs.evaluateAll((all) =>
    all.forEach((dialog) => (dialog as HTMLDialogElement).showModal()),
  );
  await reading("dialog open", "dialog");
}

/** Each way `leaf` departs from what the author decides in `plain`. */
function departures(
  plain: Reading,
  leaf: Reading,
  decided: readonly ReadonlySet<string>[],
): string[] {
  const found: string[] = [];
  const served = new Map(leaf.elements.map((el) => [el.key, el]));
  for (const [i, el] of plain.elements.entries()) {
    const other = served.get(el.key);
    served.delete(el.key);
    if (!other) {
      found.push(`${el.key} is missing`);
      continue;
    }
    const differs = (from: number, to: number) =>
      el.rect.slice(from, to).some((at, n) => Math.abs(at - other.rect[from + n]!) > 1);
    for (const prop of decided[i]!)
      if (el.style[prop] !== other.style[prop])
        found.push(`${el.key} ${prop}: ${other.style[prop]}, not ${el.style[prop]}`);
    if (!["html", "body"].includes(el.key) && differs(2, 4))
      found.push(`${el.key} measures ${other.rect.slice(2)}, not ${el.rect.slice(2)}`);
    if (
      decided[i]!.has("position") &&
      ["sticky", "fixed", "absolute"].includes(el.style["position"]!) &&
      differs(0, 2)
    )
      found.push(`${el.key} stands at ${other.rect}, not ${el.rect}`);
    if (el.key === "html" && el.style["color-scheme"] !== other.style["color-scheme"])
      found.push(`the root's color-scheme is ${other.style["color-scheme"]}`);
  }
  for (const key of served.keys()) found.push(`Leaf adds ${key}`);
  const paints = plain.elements.some(
    ({ key }, i) =>
      ["html", "body"].includes(key) &&
      ["background-color", "background-image"].some((prop) => decided[i]!.has(prop)),
  );
  if (paints && (plain.short || leaf.short) && plain.ground !== leaf.ground)
    found.push(`past the body's end is ${leaf.ground}, not ${plain.ground}`);
  return found;
}

for (const name of fs.readdirSync(PLAIN).filter((file) => file.endsWith(".html"))) {
  const source = path.join(PLAIN, name);
  const companion = source.replace(/\.html$/, ".page");
  test(`an ordinary page is drawn as written: ${path.parse(name).name}`, async ({
    isolatedSession,
    serve,
    watchedBrowser,
  }) => {
    const { unwatched } = watchedBrowser;
    // A page that builds content after it loads says when it has finished, as it does to
    // assistive technology.
    const loaded = (page: Page) =>
      page.waitForFunction(
        () =>
          document.fonts.status === "loaded" &&
          !document.querySelector("body > main [aria-busy=true]"),
      );

    const served = await serve(fs.readFileSync(source, "utf8"), {
      packages: [],
      reading: false,
      ...(fs.existsSync(companion) ? { pageFilesDir: companion } : {}),
    });
    const checked = execLeaf(
      ["page", "check", served.pageDir, "--render"],
      isolatedSession.env,
    );

    const alone = await unwatched.newPage({ viewport: VIEWPORT });
    const cdp = await openDevtools(alone);
    await alone.route("http://plain.test/**", (route) => {
      const { pathname } = new URL(route.request().url());
      return route.fulfill({
        path:
          pathname === "/"
            ? source
            : path.join(companion, pathname.slice("/page/".length)),
      });
    });
    await alone.goto("http://plain.test/");
    await loaded(alone);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const written = new Map<string, readonly [Reading, ReadonlySet<string>[]]>();
    await eachReading(alone, oneFrame, async (label, reading) => {
      written.set(label, [reading, await authored(cdp)]);
    });

    const page = await unwatched.newPage({ viewport: VIEWPORT });
    await page.goto(served.url);
    await waitUntilReady(page);
    await loaded(page);
    const found: string[] = [];
    await eachReading(page, rendered, (label, reading) => {
      found.push(
        ...departures(written.get(label)![0], reading, written.get(label)![1]).map(
          (words) => `${label}: ${words}`,
        ),
      );
    });
    expect(found).toEqual([]);

    const { stdout } = await checked;
    const report = JSON.parse(stdout) as {
      browser: { ran: string[] };
      findings: { severity: string }[];
    };
    expect(report.findings.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(report.browser.ran).toContain("render check");
  });
}
