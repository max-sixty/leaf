/**
 * Film what one key sets moving, at a fifth of its speed.
 *
 * A `leaf-dev probe --journey`. `KEY` is the key, pressed after the `--do` steps, and
 * `OUT` the film, an `.mp4` of the window that starts a second before it:
 *
 *   KEY=r OUT=.tmp/films/resolve.mp4 dev/leaf-dev probe ship-review --do press:t \
 *     --journey .claude/skills/developing-leaf/scripts/film_motion.ts
 *
 * To show one part of the window, set `CROP` to its `W:H:X:Y`. It needs `ffmpeg`, since an
 * iPhone draws nothing of the WebM that Playwright records.
 *
 * It makes each `--lf-motion-*` time five times as long, which Leaf's styles and scripts
 * both read, so that a motion and what waits for its end still agree. What times itself
 * by anything else, such as a smooth scroll, shows at full speed.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import type { Page } from "playwright-core";

const SLOWED = 5;
// Before the key, and after it: longer than any motion here lasts, slowed.
const STILL_MS = 1000;
const MOVING_MS = 2500;

const slow = (page: Page) =>
  page.evaluate((by) => {
    const longer = (style: CSSStyleDeclaration, name: string, time: string) => {
      const [, number, unit] = /^([\d.]+)(m?s)$/.exec(time.trim()) ?? [];
      if (number && name.startsWith("--lf-motion-"))
        style.setProperty(name, `${Number(number) * by}${unit}`);
    };
    const read = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSPropertyRule)
          longer(document.documentElement.style, rule.name, rule.initialValue ?? "");
        else if (rule instanceof CSSStyleRule)
          for (const name of [...rule.style])
            longer(rule.style, name, rule.style.getPropertyValue(name));
        if ("cssRules" in rule) read(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets])
      read(sheet.cssRules);
  }, SLOWED);

export async function run(page: Page): Promise<string> {
  const { KEY: key, OUT: film, CROP: crop } = process.env;
  if (!key || !film) throw new Error("set KEY and OUT");
  await slow(page);
  const recorded = `${film}.webm`;
  await page.screencast.start({
    path: recorded,
    size: page.viewportSize()!,
    fps: 60,
    quality: 100,
  });
  await page.waitForTimeout(STILL_MS);
  await page.keyboard.press(key);
  await page.waitForTimeout(MOVING_MS);
  await page.screencast.stop();
  const cropped = crop ? ["-vf", `crop=${crop}`] : [];
  const phones = ["-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  const convert = ["-v", "error", "-y", "-i", recorded, ...cropped, ...phones, film];
  execFileSync("ffmpeg", convert);
  rmSync(recorded);
  return film;
}
