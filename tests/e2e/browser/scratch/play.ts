import fs from "node:fs";
import type { Locator, Page } from "playwright/test";
import { leafPage } from "../../harness/serve.ts";
export const OUT = process.env["PLAY_OUT"] ?? ".tmp/play";
fs.mkdirSync(OUT, { recursive: true });
const esc = (t: string) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export const chart = (id: string, body: string, attrs = 'data-height="240"') =>
  `<lf-chart id="${id}" ${attrs}><pre>\n${esc(body)}\n</pre></lf-chart>`;
export const BODIES = {
  bars: `{ariaLabel: "bars", marks: [Plot.barY([["Mon",12],["Tue",19],["Wed",7],["Thu",15],["Fri",22]].map(([day,n])=>({day,n})), {x:"day", y:"n"})]}`,
  scatter: `{ariaLabel: "scatter", marks: [Plot.dot(Array.from({length:120},(_, i)=>({a: (i*37)%101, b: (i*53)%97, name: "p"+i})), {x:"a", y:"b", channels:{name:"name"}})]}`,
  line: `{ariaLabel: "line", x:{type:"utc"}, marks: [Plot.lineY(Array.from({length:60},(_, i)=>({t: new Date(Date.UTC(2026,0,1+i)), v: 20+10*Math.sin(i/6), s:"a"})).concat(Array.from({length:60},(_, i)=>({t: new Date(Date.UTC(2026,0,1+i)), v: 25+10*Math.cos(i/6), s:"b"}))), {x:"t", y:"v", stroke:"s"})]}`,
  facet: `{ariaLabel: "facet", marks: [Plot.barY(["Q1","Q2","Q3"].flatMap((q,j)=>["a","b","c"].map((t,i)=>({q,t,n:3+i*4+j}))), {fx:"q", x:"t", y:"n", fill:"t"})]}`,
  brush: `{ariaLabel: "brush", marks: [Plot.dot(Array.from({length:30},(_, i)=>({a:i, b:(i*7)%19})), {x:"a", y:"b"}), ...(Plot.brushX ? [Plot.brushX()] : [])]}`,
  titled: `{ariaLabel: "titled", marks: [Plot.barY([["Mon",12],["Tue",19],["Wed",7],["Thu",15]].map(([day,n])=>({day,n})), {x:"day", y:"n", title: (d)=>d.day+" deploys, the whole region\\n"+d.n+" shipped\\nTwo were rolled back after the canary\\nOwner: platform"})]}`,
  longname: `{ariaLabel: "long", marks: [Plot.barY([1,2,3,4,5,6,7,8,9,10,11,12].map((n)=>({n, day:"d"+n})), {x:"day", y:"n", title: (d)=>"Checkout service deploys in the re".padEnd(34+d.n*1, "gionally wide")+"\\n"+d.n+" shipped"})]}`,
};
export const OWN = leafPage("play", '<h1 id="t">Play</h1><button id="before">Before</button>' +
  Object.entries(BODIES).map(([id, b]) => `<h2 id="h-${id}">${id}</h2>` + chart(id, b)).join("") + "<p id='end'>The end.</p>");
export const tipState = (page: Page) => page.evaluate(() => {
  const tip = document.querySelector("lf-chart .lf-preview");
  const f = document.activeElement;
  const r = tip?.getBoundingClientRect();
  return {
    tip: tip ? [...tip.querySelectorAll(".lf-preview-word,.lf-preview-detail")].map((e) => e.textContent) : null,
    sign: Boolean(tip?.querySelector(".lf-chart-comment")),
    box: r && [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10),
    focus: f ? f.tagName.toLowerCase() + (f.id ? "#" + f.id : "") + "." + String((f as HTMLElement).className).slice(0, 60) : null,
  };
});
// Client centres of the points an author would click: the drawn bars or dots.
export const marks = (c: Locator) => c.evaluate((el) =>
  [...el.querySelectorAll("[data-lf-plot=bar] rect, [data-lf-plot=dot] circle")].map((n) => {
    const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.y, h: r.height };
  }));
