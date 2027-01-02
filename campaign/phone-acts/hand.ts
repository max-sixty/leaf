/** One person's hand at one device: a mouse and keys at a desk, or a finger on a phone.
 *  Every press, key and scroll an act makes goes through here, which counts it, reads the
 *  window just before it, and keeps a picture with the place it lands marked. */
import fs from "node:fs";
import path from "node:path";
import type {
  Browser,
  CDPSession,
  Frame,
  Locator,
  Page,
} from "playwright/test";
import { OVERLAID_KEYBOARD } from "../../tests/e2e/browser/on-screen-keyboard.ts";
import { waitUntilReady } from "../../tests/e2e/harness/waits.ts";
import type { ServedPage } from "../../tests/e2e/harness/serve.ts";

/** What an iPhone's keyboard, with its suggestions row, covers of an 844px window. */
export const KEYBOARD = 336;
/** How far one flick or one turn of a wheel carries the page, as a share of the window. */
const REACH = 0.7;

export type Device = "desk" | "phone";
type Target = Locator | readonly [number, number];
export interface Step {
  kind: "press" | "hold" | "drag" | "key" | "type" | "scroll" | "look";
  what: string;
  /** How much of the window Leaf's own parts cover, and the keyboard, just before. */
  leaf: number;
  keyboard: number;
  /** How much of what the act is about stands in clear sight, or null with no subject. */
  subject: number | null;
  /** Width and height a press at the target answers over. */
  hit?: [number, number];
  /** Whether the target could be seen and touched without scrolling. */
  seen?: boolean;
  /** Why only someone told would know to do this. */
  told?: string;
  px?: number;
  turns?: number;
  picture: string;
  at?: [number, number];
}
export interface Words {
  why?: string;
  /** Only someone told about it would do this, because … */
  told?: string;
}

const LEAF_PARTS =
  ".lf-chrome, .lf-floating-panel, .lf-page-dialog, .lf-pane-rest, .lf-tooltip, [data-lf-runtime].lf-ui";

export class Hand {
  steps: Step[] = [];
  notes: string[] = [];
  subject: Locator | null = null;
  #cdp: CDPSession | null = null;
  #up = false;
  readonly device: Device;
  readonly engine: string;
  page: Page;
  readonly served: ServedPage;
  readonly dir: string;
  constructor(
    device: Device,
    engine: string,
    page: Page,
    served: ServedPage,
    dir: string,
  ) {
    this.device = device;
    this.engine = engine;
    this.page = page;
    this.served = served;
    this.dir = dir;
  }

  get phone() {
    return this.device === "phone";
  }
  /** Leaf's panel, and a part of it. */
  panel(selector = "") {
    return this.page.locator(`.lf-floating-panel ${selector}`.trim());
  }
  async cdp() {
    return (this.#cdp ??= await this.page.context().newCDPSession(this.page));
  }

  /** Let what the last input began come to rest, and raise or lower the keyboard. */
  async settle(ms = 450) {
    await this.page.waitForTimeout(ms);
    if (!this.phone) return;
    for (let i = 0; i < 3; i += 1) {
      const typing = await this.typing();
      if (typing === this.#up) break;
      this.#up = typing;
      await this.page.evaluate(
        (h) => (window as unknown as { __cover(h: number): void }).__cover(h),
        typing ? KEYBOARD : 0,
      );
      await this.page.waitForTimeout(450);
    }
  }
  /** Whether a field that takes words has focus, in this page or one it frames. */
  async typing(): Promise<boolean> {
    for (const frame of this.page.frames()) {
      const typing = await frame
        .evaluate(() => {
          if (window.top !== window && !document.hasFocus()) return false;
          let at: Element | null = document.activeElement;
          while (at?.shadowRoot?.activeElement)
            at = at.shadowRoot.activeElement;
          return Boolean(
            at?.matches(
              'leaf-text, textarea, [contenteditable]:not([contenteditable="false"]), input:not([type]), input:is([type=text], [type=search], [type=number], [type=email], [type=url])',
            ) && !(at as HTMLInputElement).readOnly,
          );
        })
        .catch(() => false);
      if (typing) return true;
    }
    return false;
  }

  #window() {
    const { width, height } = this.page.viewportSize()!;
    return { width, height, shown: height - (this.#up ? KEYBOARD : 0) };
  }

  /** For each point, in a frame's own window: what stands on top there. */
  async #tops(
    frame: Frame,
    points: readonly (readonly [number, number])[],
  ): Promise<("leaf" | "page" | "none")[]> {
    const read = await frame.evaluate(
      ({ points, parts }) => {
        const across = (from: Element | null, selector: string) => {
          for (let at = from; at;) {
            const found = at.closest(selector);
            if (found) return found;
            const root = at.getRootNode();
            at = root instanceof ShadowRoot ? root.host : null;
          }
          return null;
        };
        const frames = [...document.querySelectorAll("iframe")];
        return points.map(([x, y]) => {
          let at = document.elementFromPoint(x, y);
          while (at?.shadowRoot) {
            const inner = at.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === at) break;
            at = inner;
          }
          if (!at) return { top: "none" as const };
          if (at instanceof HTMLIFrameElement && !across(at, parts)) {
            const box = at.getBoundingClientRect();
            return {
              top: "frame" as const,
              index: frames.indexOf(at),
              x: x - box.left - at.clientLeft,
              y: y - box.top - at.clientTop,
            };
          }
          // A draft being edited is the page's own words.
          const leaf = across(at, parts) && !across(at, ".lf-draft-edit");
          return { top: leaf ? ("leaf" as const) : ("page" as const) };
        });
      },
      { points, parts: LEAF_PARTS },
    );
    const inner = new Map<number, { i: number; at: [number, number] }[]>();
    read.forEach((r, i) => {
      if (r.top === "frame")
        inner.set(r.index, [
          ...(inner.get(r.index) ?? []),
          { i, at: [r.x, r.y] },
        ]);
    });
    const tops = read.map((r) => (r.top === "frame" ? "page" : r.top)) as (
      "leaf" | "page" | "none"
    )[];
    for (const [index, held] of inner) {
      const handle = await frame.locator("iframe").nth(index).elementHandle();
      const child = await handle?.contentFrame();
      if (!child) continue;
      const answers = await this.#tops(
        child,
        held.map(({ at }) => at),
      ).catch(() => null);
      if (answers) held.forEach(({ i }, n) => (tops[i] = answers[n]!));
    }
    return tops;
  }

  /** The shares of the window that Leaf's parts and the keyboard cover, and of the
   *  subject that stands clear. */
  async look(): Promise<Pick<Step, "leaf" | "keyboard" | "subject">> {
    const { width, height, shown } = this.#window();
    const points: [number, number][] = [];
    const [across, down] = [26, 40];
    for (let i = 0; i < across; i += 1)
      for (let j = 0; j < down; j += 1)
        points.push([
          ((i + 0.5) * width) / across,
          ((j + 0.5) * height) / down,
        ]);
    const tops = await this.#tops(this.page.mainFrame(), points);
    const leaf =
      tops.filter((top, i) => top === "leaf" && points[i]![1] < shown).length /
      points.length;
    let subject: number | null = null;
    if (this.subject) {
      const box = await this.subject
        .first()
        .boundingBox({ timeout: 500 })
        .catch(() => null);
      subject = 0;
      if (box) {
        const over: [number, number][] = [];
        for (let i = 0; i < 9; i += 1)
          for (let j = 0; j < 9; j += 1)
            over.push([
              box.x + ((i + 0.5) * box.width) / 9,
              box.y + ((j + 0.5) * box.height) / 9,
            ]);
        const inWindow = over.filter(
          ([x, y]) => x >= 0 && x < width && y >= 0 && y < shown,
        );
        const own = inWindow.length
          ? await this.#tops(this.page.mainFrame(), inWindow)
          : [];
        subject = own.filter((top) => top === "page").length / over.length;
      }
    }
    return { leaf, keyboard: (height - shown) / height, subject };
  }

  /** How far from `at` a press still lands in the same control. */
  async #hit(
    target: Target,
    at: readonly [number, number],
  ): Promise<[number, number]> {
    if (!("boundingBox" in target)) return [0, 0];
    const box = (await target.boundingBox())!;
    return target.evaluate(
      (node, { x, y }) => {
        const control =
          node.closest(
            "button, a, [role=button], input, select, summary, label, leaf-text, lf-option, [data-lf-control], [role=tab], [role=option]",
          ) ?? node;
        const answers = (px: number, py: number) => {
          let top = document.elementFromPoint(px, py);
          while (top) {
            if (control.contains(top) || top === control) return true;
            const inner: Element | null | undefined =
              top.shadowRoot?.elementFromPoint(px, py);
            if (inner && inner !== top) top = inner;
            else return false;
          }
          return false;
        };
        if (!answers(x, y)) {
          const { width, height } = control.getBoundingClientRect();
          return [width, height] as [number, number];
        }
        const run = (dx: number, dy: number) => {
          let n = 0;
          while (n < 400 && answers(x + dx * (n + 1), y + dy * (n + 1))) n += 1;
          return n;
        };
        return [run(1, 0) + run(-1, 0) + 1, run(0, 1) + run(0, -1) + 1] as [
          number,
          number,
        ];
      },
      // In the target's own frame.
      await target.evaluate(
        (node, { left, top, x, y }) => {
          const own = node.getBoundingClientRect();
          return { x: x - left + own.left, y: y - top + own.top };
        },
        { left: box.x, top: box.y, x: at[0], y: at[1] },
      ),
    );
  }

  async #point(target: Target): Promise<[number, number]> {
    if (!("boundingBox" in target)) return [target[0], target[1]];
    const first = target;
    // A wrapped phrase's box can have another line at its middle, so take its first line.
    const at = await first.evaluate((node) => {
      const [line] = node.getClientRects();
      const box = node.getBoundingClientRect();
      const r = line && node.getClientRects().length > 1 ? line : box;
      return [
        r.left + r.width / 2 - box.left,
        r.top + r.height / 2 - box.top,
      ] as const;
    });
    const box = await first.boundingBox();
    if (!box) throw new Error(`nothing drawn for ${String(target)}`);
    return [box.x + at[0], box.y + at[1]];
  }

  async #step(
    kind: Step["kind"],
    what: string,
    words: Words,
    more: Partial<Step> = {},
  ): Promise<Step> {
    const picture = path.join(
      this.dir,
      `${this.device}-${String(this.steps.length).padStart(2, "0")}.png`,
    );
    const step: Step = {
      kind,
      what,
      ...(await this.look()),
      ...words,
      ...more,
      picture,
    };
    await this.page.screenshot({ path: picture, animations: "allow" });
    this.steps.push(step);
    return step;
  }

  /** Press `target`, scrolling to it first where it's out of sight or out of reach. */
  async press(what: string, target: Target, words: Words = {}) {
    await this.#aim("press", what, target, words, (x, y) =>
      this.phone
        ? this.page.touchscreen.tap(x, y)
        : this.page.mouse.click(x, y),
    );
  }
  async altPress(what: string, target: Target, words: Words = {}) {
    await this.key("Alt (held)", words, false);
    await this.#aim("press", what, target, {}, async (x, y) => {
      await this.page.mouse.move(x, y);
      await this.page.keyboard.down("Alt");
      await this.page.waitForTimeout(250);
      await this.page.mouse.click(x, y);
      await this.page.keyboard.up("Alt");
    });
  }
  /** Hold a finger on `target` for most of a second. */
  async hold(what: string, target: Target, words: Words = {}) {
    await this.#aim("hold", what, target, words, async (x, y) => {
      if (this.engine !== "chromium")
        return this.page.evaluate(
          async ([x, y]) => {
            const at = document.elementFromPoint(x!, y!)!;
            const send = (type: string) =>
              at.dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  composed: true,
                  clientX: x!,
                  clientY: y!,
                  pointerType: "touch",
                  isPrimary: true,
                  pointerId: 7,
                }),
              );
            send("pointerdown");
            await new Promise((done) => setTimeout(done, 700));
            send("pointerup");
          },
          [x, y],
        );
      const cdp = await this.cdp();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      await this.page.waitForTimeout(700);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    });
  }
  async #aim(
    kind: "press" | "hold",
    what: string,
    target: Target,
    words: Words,
    act: (x: number, y: number) => Promise<unknown>,
  ) {
    if ("boundingBox" in target)
      await target.waitFor({ state: "visible", timeout: 6000 });
    let seen = await this.reachable(target);
    if (!seen) {
      await this.scrollTo(what, target);
      seen = false;
    }
    const [x, y] = await this.#point(target);
    const hit = await this.#hit(target, [x, y]);
    await this.#step(kind, what, words, {
      at: [x, y],
      seen,
      ...(hit[0] ? { hit: [Math.round(hit[0]), Math.round(hit[1])] } : {}),
    });
    await act(x, y);
    await this.settle();
  }
  /** Whether the middle of `target` is in the window, clear of the keyboard and of
   *  anything drawn over it. */
  async reachable(target: Target): Promise<boolean> {
    if (!("boundingBox" in target)) return true;
    const [x, y] = await this.#point(target);
    const { width, shown } = this.#window();
    if (x < 0 || x > width || y < 2 || y > shown - 2) return false;
    const frame = (await (await target.elementHandle())?.ownerFrame()) ?? null;
    if (!frame) return true;
    const box = (await target.boundingBox())!;
    return target.evaluate(
      (node, [dx, dy]) => {
        const own = node.getBoundingClientRect();
        let top = document.elementFromPoint(own.left + dx!, own.top + dy!);
        while (top) {
          if (node.contains(top) || top.contains(node)) return true;
          const root = node.getRootNode();
          if (root instanceof ShadowRoot && top === root.host) return true;
          const inner: Element | null | undefined =
            top.shadowRoot?.elementFromPoint(own.left + dx!, own.top + dy!);
          if (!inner || inner === top) return false;
          top = inner;
        }
        return false;
      },
      [x - box.x, y - box.y],
    );
  }

  /** Flick or wheel until `target` stands a third of the way down the window that's left. */
  async scrollTo(what: string, target: Locator) {
    const { shown } = this.#window();
    await target.waitFor({ state: "attached", timeout: 6000 });
    // What scrolls: the nearest box that can, in the target's document.
    const need = await target.evaluate((node, shown) => {
      const box = node.getBoundingClientRect();
      const around = (at: Node): Element | null =>
        at.parentElement ??
        (at.getRootNode() instanceof ShadowRoot
          ? (at.getRootNode() as ShadowRoot).host
          : null);
      for (let at = around(node); at; at = around(at)) {
        const style = getComputedStyle(at);
        if (
          at === document.documentElement ||
          (/(auto|scroll)/.test(style.overflowY) &&
            at.scrollHeight > at.clientHeight + 1 &&
            at !== document.body)
        ) {
          const root = at === document.documentElement;
          const port = root
            ? { top: 0, height: innerHeight }
            : at.getBoundingClientRect();
          const foot = Math.min(port.top + port.height, shown);
          const want =
            box.top +
            Math.min(box.height, 60) / 2 -
            ((port.top + foot) / 2) * 0.8;
          const room = at.scrollHeight - at.clientHeight - at.scrollTop;
          const by = Math.max(-at.scrollTop, Math.min(room, want));
          at.setAttribute("data-phone-acts-scroll", "");
          return { by, height: foot - port.top };
        }
      }
      return { by: 0, height: innerHeight };
    }, shown);
    if (Math.abs(need.by) >= 2) {
      const turns = Math.max(
        1,
        Math.ceil(Math.abs(need.by) / (need.height * REACH)),
      );
      await this.#step(
        "scroll",
        `to ${what}`,
        {},
        { px: Math.round(need.by), turns },
      );
    }
    await target.evaluate((_node, by) => {
      const at = document.querySelector("[data-phone-acts-scroll]");
      const scroller = at ?? (document.scrollingElement as Element);
      scroller.scrollBy({ top: by, behavior: "instant" });
      at?.removeAttribute("data-phone-acts-scroll");
    }, need.by);
    await this.settle(350);
  }
  /** Read `target` from its left edge to its right: nothing where it fits. */
  async across(what: string, target: Locator) {
    const box = await target.first().evaluate((node) => {
      const all = [node, ...node.querySelectorAll("*")];
      for (const one of node.querySelectorAll("*"))
        if (one.shadowRoot) all.push(...one.shadowRoot.querySelectorAll("*"));
      let most = { over: 0, width: 1 };
      for (const at of all) {
        if (!/(auto|scroll)/.test(getComputedStyle(at).overflowX)) continue;
        const over = at.scrollWidth - at.clientWidth;
        if (over > most.over) {
          most = { over, width: at.clientWidth };
          document
            .querySelectorAll("[data-phone-acts-across]")
            .forEach((n) => n.removeAttribute("data-phone-acts-across"));
          at.setAttribute("data-phone-acts-across", "");
          (window as unknown as { __across: Element }).__across = at;
        }
      }
      return most;
    });
    if (box.over < 2) return;
    const turns = Math.ceil(box.over / (box.width * REACH));
    await this.#step(
      "scroll",
      `sideways over ${what}`,
      {},
      { px: box.over, turns },
    );
    await target
      .first()
      .evaluate(() =>
        (window as unknown as { __across: Element }).__across.scrollBy({
          left: 1e5,
          behavior: "instant",
        }),
      );
    await this.settle(350);
  }
  /** Read down `target` to its foot, from its top at the window's top. */
  async down(what: string, target: Locator) {
    const box = (await target.first().boundingBox())!;
    const { shown } = this.#window();
    const foot = this.phone ? 62 : 58;
    const over = box.y + box.height - (shown - foot);
    if (over > 2) await this.scroll(`down ${what}`, over);
  }
  /** Read a thread from its first message to its last, in whatever box scrolls it. */
  async thread(what: string) {
    const box = await this.page.evaluate(() => {
      let most = { over: 0, height: 1 };
      for (const at of document.querySelectorAll(
        ".lf-chrome *, .lf-floating-panel *, .lf-margin-preview, .lf-margin-preview *",
      )) {
        if (!/(auto|scroll)/.test(getComputedStyle(at).overflowY)) continue;
        const over = at.scrollHeight - at.clientHeight;
        if (at.clientHeight > 60 && over > most.over)
          most = { over, height: at.clientHeight };
      }
      return most;
    });
    if (box.over > 2)
      await this.#step(
        "scroll",
        what,
        {},
        {
          px: box.over,
          turns: Math.ceil(box.over / (box.height * REACH)),
        },
      );
  }
  /** Scroll the page by a distance, as someone reading on does. */
  async scroll(what: string, px: number, over?: readonly [number, number]) {
    const { width, shown } = this.#window();
    const turns = Math.max(1, Math.ceil(Math.abs(px) / (shown * REACH)));
    await this.#step("scroll", what, {}, { px, turns });
    const [x, y] = over ?? [width / 2, shown / 2];
    if (this.phone) {
      // A finger's own move first: Leaf holds a field above the keyboard until one scrolls.
      if (this.engine === "chromium") {
        const cdp = await this.cdp();
        const by = Math.sign(px) * 80;
        const was = await this.page.evaluate(() => scrollY);
        for (let i = 0; i <= 8; i += 1) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: i ? "touchMove" : "touchStart",
            touchPoints: [{ x, y: y - (by * i) / 8 }],
          });
          await this.page.waitForTimeout(16);
        }
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await this.page.waitForTimeout(500);
        px -= (await this.page.evaluate(() => scrollY)) - was;
      }
      await this.page.evaluate(
        (px) => scrollBy({ top: px, behavior: "instant" }),
        px,
      );
    } else {
      await this.page.mouse.move(x, y);
      await this.page.mouse.wheel(0, px);
    }
    await this.settle(400);
  }
  /** Drag from one point to another, by mouse or finger. */
  async drag(
    what: string,
    from: readonly [number, number],
    to: readonly [number, number],
    words: Words = {},
  ) {
    await this.#step("drag", what, words, { at: [from[0], from[1]] });
    if (this.phone && this.engine === "chromium") {
      const cdp = await this.cdp();
      const send = (
        type: "touchStart" | "touchMove" | "touchEnd",
        x?: number,
        y?: number,
      ) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: x === undefined ? [] : [{ x, y: y! }],
        });
      await send("touchStart", ...from);
      for (let i = 1; i <= 10; i += 1) {
        await send(
          "touchMove",
          from[0] + ((to[0] - from[0]) * i) / 10,
          from[1] + ((to[1] - from[1]) * i) / 10,
        );
        await this.page.waitForTimeout(16);
      }
      await send("touchEnd");
    } else {
      await this.page.mouse.move(...(from as [number, number]));
      await this.page.mouse.down();
      await this.page.mouse.move(...(to as [number, number]), { steps: 10 });
      await this.page.mouse.up();
    }
    await this.settle();
  }

  /** Draw a ring in the middle of `box`. */
  async ring(
    what: string,
    box: { x: number; y: number; width: number; height: number },
    words: Words = {},
  ) {
    const r = Math.min(40, box.height / 4);
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    const at = (i: number): [number, number] => [
      cx + r * Math.cos((i / 12) * 2 * Math.PI),
      cy + r * Math.sin((i / 12) * 2 * Math.PI),
    ];
    await this.#step("drag", what, words, { at: [cx, cy] });
    if (this.phone && this.engine !== "chromium") {
      await this.page.evaluate(
        async (points) => {
          const on = document.elementFromPoint(...points[0]!)!;
          for (const [i, [x, y]] of points.entries()) {
            const type =
              i === 0 ? "down" : i === points.length - 1 ? "up" : "move";
            on.dispatchEvent(
              new PointerEvent(`pointer${type}`, {
                bubbles: true,
                cancelable: true,
                composed: true,
                clientX: x,
                clientY: y,
                pointerType: "touch",
                isPrimary: true,
                pointerId: 11,
                buttons: type === "up" ? 0 : 1,
              }),
            );
            await new Promise((done) => setTimeout(done, 20));
          }
        },
        Array.from({ length: 13 }, (_, i) => at(i)),
      );
    } else if (this.phone) {
      const cdp = await this.cdp();
      for (let i = 0; i <= 12; i += 1) {
        const [x, y] = at(i);
        await cdp.send("Input.dispatchTouchEvent", {
          type: i ? "touchMove" : "touchStart",
          touchPoints: [{ x, y }],
        });
        await this.page.waitForTimeout(20);
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    } else {
      await this.page.mouse.move(...at(0));
      await this.page.mouse.down();
      for (let i = 1; i <= 12; i += 1) await this.page.mouse.move(...at(i));
      await this.page.mouse.up();
    }
    await this.settle();
  }

  /** Select `words` in `inside`: a drag of the mouse, or on a phone a hold on the first
   *  word and, for more than one, a drag of the handle that the phone draws there. */
  async select(inside: string | Locator, words: string, frame?: Frame) {
    const held =
      typeof inside === "string"
        ? (frame ?? this.page).locator(inside)
        : inside;
    const ends = () =>
      held.first().evaluate((node, words) => {
        const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const parts: Text[] = [];
        while (text.nextNode()) parts.push(text.currentNode as Text);
        const whole = parts.map((part) => part.data).join("");
        const flat = new RegExp(
          words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"),
        ).exec(whole);
        if (!flat) throw new Error(`no “${words}” there`);
        const place = (index: number): [Text, number] => {
          for (const part of parts) {
            if (index <= part.length) return [part, index];
            index -= part.length;
          }
          throw new Error("past the end");
        };
        const range = document.createRange();
        range.setStart(...place(flat.index));
        range.setEnd(...place(flat.index + flat[0].length));
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const first = rects[0]!;
        const last = rects.at(-1)!;
        const own = node.getBoundingClientRect();
        return {
          from: [
            first.left + 1 - own.left,
            first.top + first.height / 2 - own.top,
          ],
          to: [last.right - 1 - own.left, last.top + last.height / 2 - own.top],
          height: first.height,
        };
      }, words);
    let at = await ends();
    let box = (await held.first().boundingBox())!;
    const { shown } = this.#window();
    if (box.y + at.from[1]! < 10 || box.y + at.to[1]! > shown - 60) {
      await this.scrollTo(`“${words}”`, held.first());
      at = await ends();
      box = (await held.first().boundingBox())!;
    }
    const from: [number, number] = [box.x + at.from[0]!, box.y + at.from[1]!];
    const to: [number, number] = [box.x + at.to[0]!, box.y + at.to[1]!];
    if (!this.phone) return this.drag(`across “${words}”`, from, to);
    await this.#step(
      "hold",
      `the first word of “${words}”`,
      {},
      {
        at: [from[0] + 8, from[1]],
        seen: true,
      },
    );
    const pick = (only: string) =>
      held.first().evaluate((node, words) => {
        const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const parts: Text[] = [];
        while (text.nextNode()) parts.push(text.currentNode as Text);
        const whole = parts.map((part) => part.data).join("");
        const found = new RegExp(
          words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"),
        ).exec(whole)!;
        const place = (index: number): [Text, number] => {
          for (const part of parts) {
            if (index <= part.length) return [part, index];
            index -= part.length;
          }
          throw new Error("past the end");
        };
        const a = place(found.index);
        const b = place(found.index + found[0].length);
        getSelection()!.setBaseAndExtent(a[0], a[1], b[0], b[1]);
      }, only);
    // Chromium makes no long press of a touch it is sent, so the selection it would make
    // is set, between the finger's own down and up.
    const [x, y] = [from[0] + 8, from[1]];
    const fire = (type: string) =>
      held.first().evaluate(
        (node, { type, x, y }) =>
          node.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              composed: true,
              clientX: x,
              clientY: y,
              pointerType: "touch",
              isPrimary: true,
              pointerId: 9,
            }),
          ),
        { type, x, y },
      );
    await fire("pointerdown");
    const [first] = words.split(" ");
    await pick(first!);
    await this.page.waitForTimeout(600);
    await fire("pointercancel");
    await this.settle();
    if (words.includes(" ")) {
      await this.#step(
        "drag",
        `the handle to the end of “${words}”`,
        {},
        {
          at: to,
          seen: true,
        },
      );
      await pick(words);
      await this.settle();
    }
  }

  /** A press on something the phone itself draws, which a browser under test lacks. */
  async own(what: string, at: readonly [number, number]) {
    await this.#step("press", what, {}, { at: [at[0], at[1]], seen: true });
  }
  async key(key: string, words: Words = {}, send = true) {
    await this.#step("key", key, words);
    if (send) {
      for (const one of key.split(" "))
        await this.page.keyboard.press(
          /^[A-Z]$/.test(one) ? `Shift+${one}` : one,
        );
      await this.settle();
    }
  }
  async type(words: string) {
    await this.#step("type", words, {});
    await this.page.keyboard.insertText(words);
    await this.settle(300);
  }
  /** What the act leaves on the screen, which costs nothing. */
  async end(what = "done") {
    await this.#step("look", what, {});
  }
  note(words: string) {
    this.notes.push(words);
  }
}

export async function openHand(
  browser: Browser,
  engine: string,
  device: Device,
  served: ServedPage,
  dir: string,
  at = "",
  /** A proposal to try the act on (`proposed/<name>.js`). */
  proposed = process.env.PROPOSED,
): Promise<Hand> {
  const phone = device === "phone";
  const context = await browser.newContext({
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    deviceScaleFactor: phone ? 2 : 1,
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: "no-preference",
  });
  await context.addInitScript({ path: "dev/scripts/person.js" });
  if (phone) await context.addInitScript(OVERLAID_KEYBOARD);
  if (proposed)
    await context.addInitScript({
      path: `campaign/phone-acts/proposed/${proposed}.js`,
    });
  const page = await context.newPage();
  await page.goto(served.baseUrl + at, { waitUntil: "load" });
  await waitUntilReady(page).catch(() => {});
  fs.mkdirSync(dir, { recursive: true });
  const hand = new Hand(device, engine, page, served, dir);
  await hand.settle(900);
  return hand;
}
