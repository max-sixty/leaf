/** Words laid out in their own direction, whichever way the page reads: what a user or
 *  an agent writes, and Leaf's own words in the chrome. */
import {
  openPanelThread,
  openQuestions,
  openThreads,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { openPage, sending } from "../harness/waits.ts";

test.use({ watchShifts: false });

const ALL_ENGINES = { tag: ["@firefox", "@webkit"] };
const ARABIC = "هل هذا الزر أوضح من Cancel؟";
const GERMAN = "Alles klar!";
const LONG = Array.from({ length: 6 }, () => "هل هذا الزر أوضح من غيره").join(" ");

const PAGES = {
  ltr: [leafPage("Plan", '<p id="lede">Which button reads best?</p>'), ARABIC] as const,
  rtl: [
    leafPage("خطة", '<p id="lede">أي زر أوضح للقارئ؟</p>').replace(
      '<html lang="en">',
      '<html lang="ar" dir="rtl">',
    ),
    GERMAN,
  ] as const,
};

// The field's words stand in a closed tree, which this lets the test read.
const KEEP_ROOTS =
  "(() => { const a = Element.prototype.attachShadow; Element.prototype.attachShadow = function (o) { return (this.testRoot = a.call(this, o)); }; })();";

type ElementWithTestRoot = Element & { testRoot?: ShadowRoot };

/** Which way the line `words` reads: `rtl` where its last character stands left of its first. */
function readsDirection(node: ElementWithTestRoot, words: string): string {
  const root = node.testRoot?.querySelector(".cm-content") ?? node;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const letters: Array<readonly [Text, number]> = [];
  let said = "";
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    for (let at = 0; at < t.data.length; at += 1) letters.push([t, at]);
    said += t.data;
  }
  const from = said.indexOf(words);
  if (from < 0) return `no ${words} in ${said}`;
  const left = ([t, at]: readonly [Text, number]) => {
    const r = document.createRange();
    r.setStart(t, at);
    r.setEnd(t, at + 1);
    return r.getBoundingClientRect().left;
  };
  return left(letters[from + words.length - 1]!) < left(letters[from]!) ? "rtl" : "ltr";
}

/** Whether a line's box shows the first letter of `words` and cuts its last. */
function cutsItsEnd(node: Element, words: string): [boolean, boolean] | string {
  const text = [node, ...node.querySelectorAll("*")]
    .flatMap((at) => [...at.childNodes])
    .find(
      (at): at is Text =>
        at.nodeType === Node.TEXT_NODE && (at as Text).data.includes(words),
    );
  if (!text) return `no ${words} in ${node.textContent}`;
  const box = node.getBoundingClientRect();
  const shows = (at: number) => {
    const r = document.createRange();
    r.setStart(text, at);
    r.setEnd(text, at + 1);
    const { left, right } = r.getBoundingClientRect();
    // WebKit gives a letter it cut no width, at the ellipsis.
    return right > left && left >= box.left - 1 && right <= box.right + 1;
  };
  const from = text.data.indexOf(words);
  return [shows(from), shows(from + words.length - 1)];
}

/** Whether a box's words start at its right. */
function startsAtItsRight(node: Element): boolean {
  const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
  if (!words) return false;
  const r = document.createRange();
  r.setStart(words, 0);
  r.setEnd(words, 1);
  const inner = Number.parseFloat(getComputedStyle(node).paddingRight);
  return (
    Math.abs(
      node.getBoundingClientRect().right - inner - r.getBoundingClientRect().right,
    ) < 2
  );
}

test("words read in their own direction", ALL_ENGINES, async ({ browser, serve }) => {
  for (const pageReads of ["ltr", "rtl"] as const) {
    await test.step(pageReads, async () => {
      const [source, words] = PAGES[pageReads];
      const own = pageReads === "ltr" ? "rtl" : "ltr";
      const served = await serve(
        source.replace("</main>", `<p id="other">${words}</p></main>`),
      );
      const root = served.appendEvent({
        kind: "comment",
        author: "agent",
        agent: "Claude",
        revision: 1,
        text: words,
        anchor: { element: "other", quote: words },
      }).id;
      const page = await browser.newPage();
      await page.addInitScript(KEEP_ROOTS);
      await openPage(page, served.url);

      await openThreads(page);
      expect(
        await page
          .locator(".lf-fp-thread .lf-fp-label")
          .evaluate(readsDirection, words),
      ).toBe(own);
      const thread = await openPanelThread(page, root);
      const reply = page.locator(".lf-fp-field leaf-text");
      await writeField(reply, words);
      expect(await reply.evaluate(readsDirection, words)).toBe(own);
      await sending(page, "reply", () => page.keyboard.press("Enter"));

      const messages = thread.locator(".lf-msg-body");
      await expect(messages).toHaveCount(2);
      for (const drawn of [
        ...(await messages.all()),
        thread.locator(".lf-thread-quote"),
      ]) {
        expect(await drawn.evaluate(readsDirection, words)).toBe(own);
      }
      await writeField(reply, `${words} \`run()\` ${words}`);
      expect(await reply.evaluate(readsDirection, "run()")).toBe("ltr");
    });
  }
});

test(
  "Leaf's own words read left to right on an Arabic page",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const question = "أي زر أوضح: Cancel أم Close؟";
    const served = await serve(
      PAGES.rtl[0].replace(
        "</main>",
        `<lf-group id="asks"><h2>${question}</h2><lf-options id="pick">` +
          '<lf-option id="a" label="الأول"></lf-option>' +
          '<lf-option id="b" label="الثاني"></lf-option></lf-options></lf-group></main>',
      ),
    );
    await page.addInitScript(KEEP_ROOTS);
    await openPage(page, served.url);

    const prompts = await Promise.all(
      (await page.locator("leaf-text").all()).map(async (field) => {
        const placeholder = await field.evaluateHandle((el) =>
          (el as ElementWithTestRoot).testRoot!.querySelector(
            ".lf-field-placeholder-words",
          )!,
        );
        try {
          const text = await placeholder.evaluate((el) => el.textContent.trim());
          return [text, await placeholder.evaluate(readsDirection, text)] as const;
        } finally {
          await placeholder.dispose();
        }
      }),
    );
    expect(prompts).toHaveLength(2);
    expect(prompts).toContainEqual(["Something else…", "ltr"]);
    expect(new Set(prompts.map(([, dir]) => dir))).toEqual(new Set(["ltr"]));

    await openQuestions(page);
    expect(
      await page.locator(".lf-fp-work-item").first().evaluate(readsDirection, question),
    ).toBe("rtl");
    await page.keyboard.press("/");
    await page.keyboard.type("Cancel");
    const count = page.locator(".lf-page-search-status");
    await expect(count).toContainText("1 of 1");
    expect(await count.evaluate(readsDirection, "1 of 1")).toBe("ltr");
  },
);

test(
  "a long Arabic title is cut at its end",
  ALL_ENGINES,
  async ({ browser, isolatedSession, serve }) => {
    const served = await serve(
      PAGES.ltr[0].replace(
        "</main>",
        `<p>See <a href="#facts">the facts</a>.</p><section id="facts"><h2>Facts</h2><ul><li>${LONG}</li></ul></section><lf-work-plan id="work"></lf-work-plan></main>`,
      ),
    );
    const leaf = async (...args: string[]) =>
      (
        JSON.parse(
          (await runLeaf(args, isolatedSession.env)).trim().split("\n").at(-1)!,
        ) as { id: string }
      ).id;
    const goal = await leaf("task", "create", served.pageDir, "page", "--title", LONG);
    await leaf(
      "task",
      "create",
      served.pageDir,
      "page",
      "--parent",
      goal,
      "--title",
      LONG,
    );
    await leaf(
      "thread",
      "create",
      served.pageDir,
      "--element",
      "lede",
      "--parent",
      goal,
      "--title",
      LONG,
      "--question",
      "--text",
      "Which one?",
    );

    for (const width of [1200, 390] as const) {
      await test.step(`width=${width}`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        await openPage(page, served.url);
        for (const drawn of [".lf-plan-goal", ".lf-plan-title"]) {
          expect(
            await page
              .locator("lf-work-plan")
              .locator(drawn, { hasText: LONG })
              .first()
              .evaluate(startsAtItsRight),
            drawn,
          ).toBe(true);
        }
        await page.getByRole("link", { name: "the facts" }).hover();
        expect(await page.locator(".lf-place-item").evaluate(cutsItsEnd, LONG)).toEqual(
          [true, false],
        );
        await openThreads(page);
        expect(
          await page.locator(".lf-fp-thread .lf-fp-label").evaluate(cutsItsEnd, LONG),
        ).toEqual([true, false]);
        await openQuestions(page);
        expect(
          await page
            .locator(".lf-rows-head .lf-row-main", { hasText: LONG })
            .evaluate(cutsItsEnd, LONG),
        ).toEqual([true, false]);
        await page.locator(".lf-fp-filters button", { hasText: "Tasks" }).click();
        const plan = page.locator(".lf-fp-settled .lf-row-main", { hasText: "Plan" });
        await expect(plan).toContainText(LONG);
        expect(await plan.evaluate(cutsItsEnd, LONG)).toEqual([true, false]);
        await plan.click();
        expect(
          await page
            .locator(".lf-fp-plan-title", { hasText: LONG })
            .first()
            .evaluate(startsAtItsRight),
        ).toBe(true);
      });
    }
  },
);

test(
  "a drawing on an Arabic page looks as it does elsewhere",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const drawings = (dir: string) => `<section dir="${dir}" id="${dir}">
<lf-chart id="${dir}-chart"><pre>{ariaLabel: "Errors", marginLeft: 100, color: {legend: true},
  marks: [Plot.barX([{team: "الفواتير", n: 12}, {team: "الحسابات", n: 42}], {x: "n", y: "team", fill: "team"})]}</pre></lf-chart>
<lf-diagram id="${dir}-diagram"><pre>
xychart-beta horizontal
  x-axis ["الفواتير", "الحسابات"]
  bar [12, 42]
</pre></lf-diagram>
<svg class="lf-drawing" viewBox="0 0 300 40"><text x="20" y="25">نسخ كامل.</text></svg></section>`;
    const served = await serve(
      leafPage("Drawings", `${drawings("ltr")}${drawings("rtl")}`),
      { packages: ["diagram"] },
    );
    await openPage(page, served.url);

    /** Where each word of a section's drawings stands across its drawing. */
    const places = (dir: string) =>
      page.locator(`#${dir} :is(svg text, [class$="-swatch"])`).evaluateAll((words) =>
        words.map((word) => {
          const drawing = word.closest("lf-chart, svg")!.getBoundingClientRect();
          const across = word.getBoundingClientRect().left - drawing.left;
          return [word.textContent, Math.round(across)] as const;
        }),
      );
    const elsewhere = await places("ltr");
    const words = elsewhere.map(([said]) => said);
    expect(words.filter((said) => said === "الفواتير")).toHaveLength(3);
    expect(words).toContain("نسخ كامل.");
    expect(await places("rtl")).toEqual(elsewhere);
    const sketched = page.locator("#rtl svg.lf-drawing text");
    expect(await sketched.evaluate(readsDirection, "نسخ كامل.")).toBe("rtl");
  },
);

test(
  "a widget's line starts where its words do, and a boxed label keeps its direction",
  ALL_ENGINES,
  async ({ browser, serve }) => {
    await test.step("RTL widget line", async () => {
      const question = "أي زر أوضح: Cancel أم Close؟";
      const served = await serve(
        PAGES.rtl[0].replace(
          "</main>",
          `<lf-group id="asks"><h2>${question}</h2><lf-options id="pick">` +
            '<lf-option id="a" label="الأول"></lf-option><lf-option id="b" label="الثاني"></lf-option>' +
            '</lf-options></lf-group><lf-my-work id="mine"></lf-my-work></main>',
        ),
        {
          events: [
            {
              kind: "comment",
              author: "user",
              revision: 1,
              text: "لماذا؟",
              anchor: { element: "pick" },
            },
          ],
        },
      );
      const page = await openPage(await browser.newPage(), served.url);
      const mine = page.locator("lf-my-work");
      await mine.locator("summary").click();
      expect(
        await mine
          .locator(".lf-my-work-record", { hasText: question })
          .evaluate(startsAtItsRight),
      ).toBe(true);
    });

    await test.step("RTL work plan on a phone", async () => {
      const served = await serve(
        PAGES.rtl[0].replace(
          "</main>",
          `<p id="about">${LONG}</p><lf-work-plan id="plan"></lf-work-plan><lf-agent-work id="work"></lf-agent-work></main>`,
        ),
        {
          events: [
            {
              kind: "comment",
              author: "user",
              revision: 1,
              text: "لماذا؟",
              anchor: { element: "about" },
            },
          ],
        },
      );
      const page = await openPage(
        await browser.newPage({ viewport: { width: 390, height: 760 } }),
        served.url,
      );
      const gap = await page
        .locator("lf-work-plan .lf-plan-line")
        .first()
        .evaluate((line) => {
          const [owner, status] = [".lf-plan-owner", ".lf-plan-status"].map((part) => {
            const range = document.createRange();
            range.selectNodeContents(line.querySelector(part)!);
            return range.getBoundingClientRect();
          });
          return owner!.left - status!.right;
        });
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(40);
      await expect(page.locator(".lf-agent-meta > [aria-hidden]")).toHaveCSS(
        "scale",
        "-1 1",
      );
    });

    await test.step("boxed label on LTR page", async () => {
      const label = "تم!";
      const served = await serve(
        PAGES.ltr[0].replace(
          "</main>",
          `<lf-filter id="find" by="${label}"><ul><li data-تم!="Yes">Yes</li><li data-تم!="No">No</li></ul></lf-filter></main>`,
        ),
      );
      const page = await openPage(await browser.newPage(), served.url);
      expect(
        await page.locator(".lf-filter-trigger").evaluate(readsDirection, label),
      ).toBe("rtl");
    });
  },
);

test(
  "words quoted from an Arabic page keep their beginning and their side",
  ALL_ENGINES,
  async ({ browser, serve }) => {
    const heading = "خطة الترحيل";
    const ts = "2026-06-01T10:00:00Z";
    const about = { kind: "comment", author: "user", revision: 1, ts } as const;
    const served = await serve(
      leafPage(heading, `<h1>${heading}</h1><p id="lede">${LONG}</p>`).replace(
        '<html lang="en">',
        '<html lang="ar" dir="rtl">',
      ),
      {
        events: [
          {
            ...about,
            id: "q",
            text: `${LONG}\n\n> ${LONG}`,
            anchor: { element: "lede", quote: LONG },
          },
        ],
      },
    );
    const page = await openPage(
      await browser.newPage({ locale: "ar-EG", viewport: { width: 390, height: 760 } }),
      served.url,
    );
    const panel = page.locator(".lf-floating-panel");
    await test.step("words selected on the page", async () => {
      await page.evaluate(() =>
        getSelection()!.selectAllChildren(document.querySelector("#lede")!),
      );
      const words = panel.locator(".lf-compose-placeholder-words");
      const quoted = LONG.slice(0, 38);
      await expect(words).toContainText(`“${quoted}`);
      expect(await words.evaluate(cutsItsEnd, quoted)).toEqual([true, false]);
      await page.evaluate(() => getSelection()!.removeAllRanges());
    });

    await test.step("the thread's quote, its place and a message's quote", async () => {
      const thread = await openPanelThread(page, "q");
      const sides = await thread.evaluate((node) =>
        [".lf-thread-quote", ".lf-msg-body blockquote"].map((selector) => {
          const { borderLeftWidth, borderRightWidth } = getComputedStyle(
            node.querySelector(selector)!,
          );
          return [parseFloat(borderLeftWidth) > 0, parseFloat(borderRightWidth) > 0];
        }),
      );
      expect(sides).toEqual([
        [false, true],
        [false, true],
      ]);
      expect(
        await thread.locator(".lf-quote-label").evaluate((node) => {
          const [label, head] = [node, node.parentElement!].map((each) =>
            each.getBoundingClientRect(),
          );
          return head!.right - label!.right;
        }),
      ).toBeLessThan(1);
      // The day, then the time, read from the right.
      expect(
        await thread
          .locator("time[data-lf-clock]")
          .first()
          .evaluate((node) => {
            const [day, time] = [...node.children].map((each) =>
              each.getBoundingClientRect(),
            );
            return day!.left > time!.left;
          }),
      ).toBe(true);
    });
  },
);

test("a phrase in rendered Markdown stands where the same phrase stands on a page", async ({
  page,
  serve,
}) => {
  const [open, phrase, close] = ["The name שלום ", "עולם (2)", " is here."];
  const served = await serve(
    leafPage(
      "Notes",
      `<p id="plain">${open}<strong>${phrase}</strong>${close}</p>
<lf-text-document id="file" label="a.md" preview="markdown"><pre>${open}**${phrase}**${close}</pre></lf-text-document>
<lf-prose-diff id="diff" before="before" after="after"></lf-prose-diff>`,
    ),
    { packages: ["diff"] },
  );
  await served.setData("before", `${open.trim()}${close}\n`);
  await served.setData("after", `${open}${phrase}${close}\n`);
  await openPage(page, served.url);
  // Whether the phrase stands left of the word written before it.
  const follows = (node: Element) => {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const at = (word: string) => {
      walk.currentNode = node;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const from = n.textContent!.indexOf(word);
        if (from < 0) continue;
        const range = document.createRange();
        range.setStart(n, from);
        range.setEnd(n, from + word.length);
        return range.getBoundingClientRect().left;
      }
      throw new Error(`no ${word}`);
    };
    return at("עולם") < at("שלום");
  };
  for (const drawn of ["#plain", "#file .lf-markdown-body p", "#diff ins"]) {
    const line = page.locator(drawn).first();
    await expect(line).toBeVisible();
    expect(
      await (drawn.endsWith("ins") ? line.locator("..") : line).evaluate(follows),
      drawn,
    ).toBe(true);
  }
});

test(
  "a search's prompt shows on an Arabic page, in its own order",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      PAGES.rtl[0].replace(
        "</main>",
        '<lf-filter id="find"><ul><li>نعم</li><li>لا</li></ul></lf-filter></main>',
      ),
    );
    await openPage(page, served.url);
    const field = page.locator('#find input[type="search"]');
    await expect(field).toHaveCSS("direction", "ltr");
    const prompted = await field.screenshot();
    await field.evaluate((el: HTMLInputElement) => (el.placeholder = ""));
    expect((await field.screenshot()).equals(prompted)).toBe(false);
    await field.fill("نعم");
    await expect(field).toHaveCSS("direction", "rtl");
  },
);

test("a fold's words stand beside its arrow", ALL_ENGINES, async ({ page, serve }) => {
  const fold = (dir: string, label: string) =>
    `<section dir="${dir}" id="${dir}"><lf-worktree-diffs id="${dir}-trees"><lf-worktree id="${dir}-tree" label="${label}" path="/w" branch="b" status="clean"></lf-worktree></lf-worktree-diffs></section>`;
  const served = await serve(
    leafPage("Trees", fold("rtl", GERMAN) + fold("ltr", "حفظ المسودات")),
    { packages: ["diff"] },
  );
  await openPage(page, served.url);
  for (const dir of ["rtl", "ltr"]) {
    const gap = await page.locator(`#${dir} .lf-worktree-label`).evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const words = range.getBoundingClientRect();
      const box = label.closest("summary")!.getBoundingClientRect();
      return label.matches(":dir(rtl)")
        ? box.right - words.right
        : words.left - box.left;
    });
    expect(gap, dir).toBeLessThan(60);
  }
});
