// Seven comments from one essay's Leaf page, each played as it happened. The frame holds
// only what was written then: the passage, the comment, Claude's reply and the change.
// What this page says about a step stands outside the frame.
import { alignText } from "/runtime/lib/text-alignment.js";

// The chart draws the β = 0 curve rising from zero where the address ends in #from-zero.
const CHART = new URL("curve.svg", import.meta.url).href;

// Comments and replies in each half hour, from Monday 7 December, 18:00.
const COUNTS = [
  0, 0, 0, 1, 0, 0, 0, 0, 1, 6, 4, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 3, 10, 12, 6, 8, 1, 0, 4, 11, 8, 1, 8, 3, 30, 22, 3, 1, 7, 2, 0, 0, 25,
  7, 17, 0, 9, 12, 18, 9, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  17, 18, 3, 8, 2, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 2, 1, 0, 0, 0, 0, 15, 3,
  6, 12, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 8, 4, 0, 1, 13, 9, 6,
  0, 3, 27, 0, 0, 2, 3,
];

// `n` is a comment's place among all of them, `at` the words it pointed at, and `after`
// the passage in the essay's next published version. An … marks where a reply is cut.
const STEPS = [
  {
    n: 32,
    day: "Tue 8 Dec",
    time: "12:13",
    tells:
      "One comment, asking for fewer asides everywhere. Four minutes later the essay was about 320 words shorter.",
    reply:
      "Done — ran a thinning pass across the whole essay, cutting ~25 parenthetical asides and secondary qualifiers (~320 words trimmed from the visible body) …",
    replyAt: "12:18",
    before:
      "Plotting average cost per request against every fixed threshold puts the minimum at 259k in my sessions, where the marginal cost of one more request meets the average. That nearly halves average cost per request against the full 1M window ($0.084 vs. $0.151). Below 259k, compacting costs more than keeping the context even if extra tokens add zero value (on a leaner setup reloading 60k–70k tokens, that minimum drops to around 140k).",
    at: "(on a leaner setup reloading 60k–70k tokens, that minimum drops to around 140k).",
    said: "I think we need to thin the whole prose of all these comments like this, the budget is attention, and it's hard to get through if we have all these non-essential comments",
    after:
      "Average cost bottoms out at 259k tokens, where marginal cost meets the average at $0.084 per request. Below that floor, compacting costs more than keeping the context even if extra tokens add zero value.",
  },
  {
    n: 190,
    day: "Tue 8 Dec",
    time: "22:31",
    tells: "One word was enough. The sentence changed 43 seconds later.",
    reply:
      "Changed line 92 to “With that cold write on top of summarizing and reloading...” and also cleaned up line 102 (“paying a cold write” → “requiring a cold write”).",
    replyAt: "22:32",
    before:
      "Once a session sits idle past an hour, the cache expires. When a compaction pays that cold rewrite on top of summarizing and reloading, a 500k compaction jumps from $1.05 warm to $4.69 cold and a full-window compaction passes $8.",
    at: "pays",
    said: "mannered",
    after:
      "Once a session sits idle past an hour, the cache expires. With that cold write on top of summarizing and reloading, a 500k compaction jumps from about $1 warm to $4.69 cold and a full-window compaction passes $8.",
  },
  {
    n: 228,
    day: "Wed 9 Dec",
    time: "00:32",
    tells:
      "Max gave the shape of the sentence and left the story to Claude, which picked one in about a minute.",
    reply:
      "Goldilocks! Updated line 25 to match the three panels left-to-right (175k / 259k / 965k) …",
    replyAt: "00:33",
    before:
      "At 700k it takes only 9 requests, though waiting that long means paying to re-read a large context across hundreds of requests. Three fixed thresholds show how compaction cost and read cost trade off across cycles:",
    at: "Three fixed thresholds show how compaction cost and read cost trade off across cycles:",
    said: "“Like [insert nursery rhyme / story reference], here's a threshold that's too low, just right, and too high”",
    after:
      "At 700k it takes only 9 requests, though waiting that long means paying to re-read a large context across hundreds of requests. Like Goldilocks, here are three thresholds: too low, just right, and too high:",
  },
  {
    n: 235,
    day: "Wed 9 Dec",
    time: "00:36",
    tells: "Two words, pointed at. They were gone 17 seconds later.",
    reply: "Cut “or nothing”.",
    replyAt: "00:37",
    before:
      "Once a PR merges and the next prompt starts a different task, old history adds little or nothing, and the most efficient threshold drops to the cost floor.",
    at: "or nothing",
    said: "cut",
    after:
      "Once a PR merges and the next prompt starts a different task, old history adds little, and the most efficient threshold drops to the cost floor.",
  },
  {
    n: 236,
    day: "Wed 9 Dec",
    time: "00:38",
    tells:
      "The complaint is one word long. Claude worked out what was wrong and rewrote the sentence in 40 seconds.",
    reply:
      "Fair — “reads the context warm” was awkward compressed phrasing. Rewrote line 99 in plain English …",
    replyAt: "00:38",
    before:
      "Checking at 55 minutes, just before expiry, reads the context warm and renews the cache. Keeping the context costs nothing extra if the session resumes within the next hour, and forces a cold write if it resumes later.",
    at: "reads the context warm",
    said: "ai-text",
    after:
      "Checking at 55 minutes, just before the cache expires, reads from the cache and renews it for another hour. Keeping the context costs nothing extra if the session resumes within that hour, and forces a cold write if it resumes later.",
  },
  {
    n: 393,
    day: "Thu 10 Dec",
    time: "15:02",
    tells: "Claude disagreed, and offered another word instead. Max took it.",
    reply:
      "“recycling trash” sounds slightly off because recycling is what you separate from trash. … “recycling plastic” sharpens the joke — plastic is the textbook thing people recycle on faith.",
    replyAt: "15:03",
    before:
      "Typing /compact into Claude Code feels a bit like recycling: virtuous, mostly on faith, unsure how much good it's doing.",
    at: "recycling",
    said: "“recycling trash”??",
    after:
      "Typing /compact into Claude Code feels a bit like recycling plastic: virtuous, mostly on faith, unsure how much good it's doing.",
  },
  {
    n: 431,
    day: "Thu 10 Dec",
    time: "18:40",
    tells:
      "Claude argued for the flat line. Max asked to see it drawn, and Claude changed its mind.",
    reply:
      "Rendered both versions … looking at the actual output, there’s no left y-axis spine at all, so the vertical stroke at x = 0 is much cleaner than I expected …",
    replyAt: "18:55",
    chart: true,
    said: "should beta=0 show a vertical line up from zero first? would that make it more consistent with the other lines?",
  },
];

const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...inside) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...inside);
  return e;
};
const still = matchMedia("(prefers-reduced-motion: reduce)");
// Where the thread goes under the passage, the frame's height changes with each step, so it
// plays only when asked.
const narrow = matchMedia("(width <= 72rem)");

// Each step passes through five phases: the passage as it stood, the words pointed at, the
// comment, the reply, and the change.
const CHANGED = 4;
let at = 0,
  playing = !still.matches && !narrow.matches,
  phase = playing ? 0 : CHANGED,
  timer,
  parts;

const NS = "http://www.w3.org/2000/svg";
function drawTime() {
  const width = 1080,
    cell = width / COUNTS.length,
    base = 176;
  const svg = document.createElementNS(NS, "svg");
  svg.id = "playback-dots";
  svg.setAttribute("viewBox", `0 0 ${width} 204`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "When each of the 431 comments was sent");
  const add = (tag, attrs, text = "") => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    e.append(text);
    svg.append(e);
    return e;
  };
  add("line", { x1: 0, x2: width, y1: base + 5, y2: base + 5, class: "rule" });
  for (const [day, halfHours] of [
    ["Tue 8 Dec", 12],
    ["Wed 9 Dec", 60],
    ["Thu 10 Dec", 108],
  ]) {
    const x = halfHours * cell;
    add("line", { x1: x, x2: x, y1: base + 5, y2: base + 12, class: "rule" });
    add("text", { x: x + 5, y: base + 23, class: "day" }, day);
  }
  const picks = new Map(STEPS.map((step, i) => [step.n, i]));
  let n = 0;
  COUNTS.forEach((count, k) => {
    for (let h = 0; h < count; h++) {
      const pick = picks.get(++n);
      const dot = add("circle", {
        id: `comment-${n}`,
        cx: (k + 0.5) * cell,
        cy: base - h * 5.8,
        r: pick == null ? 2.9 : 4.3,
        class: pick == null ? "dot" : "pick",
      });
      if (pick != null) dot.dataset.step = pick;
    }
  });
  for (const pick of svg.querySelectorAll(".pick")) svg.append(pick);
  $("playback-time").replaceChildren(svg);
}

function mark() {
  const { n } = STEPS[at];
  for (const dot of $("playback-dots").querySelectorAll("circle")) {
    dot.classList.toggle("past", +dot.id.slice(8) <= n);
    dot.classList.toggle("now", dot.dataset.step === String(at));
  }
  write("playback-where", "textContent", `Comment ${n} of 431`);
  write("playback-play", "textContent", playing ? "Pause" : "Play");
  write("playback-prev", "disabled", at === 0);
  write("playback-next", "disabled", at === STEPS.length - 1);
}

/** Sets a control's property only where it changes, since each phase redraws them all. */
function write(id, key, value) {
  const node = $(id);
  if (node[key] !== value) node[key] = value;
}

const message = (cls, by, time, words) =>
  el(
    "div",
    `message ${cls}`,
    el("p", "who", el("b", "", by), el("span", "", time)),
    el("p", "said", words),
  );

function chart(src, alt) {
  const image = el("img", "at");
  image.src = src;
  image.alt = alt;
  return image;
}

/** How long the drawn phase stays before the next. */
function hold() {
  const { said, reply, after = "" } = STEPS[at];
  return [
    700,
    550,
    1100 + said.length * 22,
    500,
    2600 + (after.length + reply.length) * 11,
  ][phase];
}

function show(step, from) {
  at = step;
  const s = STEPS[at],
    passage = el(s.chart ? "figure" : "p");
  passage.id = "playback-passage";
  let target;
  if (s.chart) {
    target = chart(CHART, "The curve for β = 0 is flat");
    passage.append(target);
  } else {
    const start = s.before.indexOf(s.at);
    target = el("span", "at", s.at);
    passage.append(
      s.before.slice(0, start),
      target,
      s.before.slice(start + s.at.length),
    );
  }
  const reply = message("reply", "Claude", s.replyAt, s.reply),
    thread = el("div", "", message("", "Max", s.time, s.said), reply);
  thread.id = "playback-thread";
  parts = { passage, target, thread, reply };
  $("playback-tells").replaceChildren(
    el("span", "count", `${at + 1} of ${STEPS.length}`),
    ` ${s.tells}`,
  );
  write("playback-when", "textContent", s.day);
  $("playback-stage").replaceChildren(el("div", "sheet", passage), thread);
  enter(from);
}

function enter(next) {
  phase = next;
  const { passage, target, thread, reply } = parts;
  target.classList.toggle("on", phase > 0 && phase < CHANGED);
  thread.classList.toggle("on", phase > 1);
  reply.classList.toggle("on", phase > 2);
  if (phase === CHANGED) {
    const { before, after } = STEPS[at];
    // A new image, since Safari keeps the old picture where only the address's # part changes.
    if (STEPS[at].chart)
      passage.replaceChildren(
        chart(`${CHART}#from-zero`, "The curve for β = 0 rises from zero"),
      );
    else
      passage.replaceChildren(
        ...alignText(before, after).map(({ kind, text }) =>
          kind === "same" ? text : el(kind === "delete" ? "del" : "ins", "", text),
        ),
      );
    if (at === STEPS.length - 1) playing = false;
  }
  mark();
  clearTimeout(timer);
  if (playing) timer = setTimeout(advance, hold());
}

function advance() {
  if (phase < CHANGED) enter(phase + 1);
  else show((at + 1) % STEPS.length, 0);
}

function go(step) {
  playing = false;
  show(step, CHANGED);
}

function start() {
  const stage = $("playback-stage");
  if (!stage || stage.firstChild) return;
  drawTime();
  show(at, phase);
}
document.body.addEventListener("click", (event) => {
  if (event.target.closest("#playback-prev")) go(at - 1);
  else if (event.target.closest("#playback-next")) go(at + 1);
  else if (event.target.closest("#playback-play")) {
    playing = !playing;
    if (playing && phase === CHANGED) advance();
    else enter(phase);
  } else if (event.target.closest("#playback-dots .pick"))
    go(+event.target.dataset.step);
});
document.addEventListener("lf-page-interface", start);
