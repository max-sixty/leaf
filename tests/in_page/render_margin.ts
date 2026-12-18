/* What tests/browser/test_render_margin.py and its journeys namesake do inside the
   page: where the reader stands across a pass of the margin, which it says it laid out
   with `lf-margin-layout` (annotation-overlay/margin-layout.ts). */

const PASS = "lf-margin-layout" satisfies keyof DocumentEventMap;

const frame = () => new Promise((done) => requestAnimationFrame(done));

type Place = { y: number; end: number };
const place = (): Place => ({
  y: window.scrollY,
  end: document.documentElement.scrollHeight - window.innerHeight,
});

/** Scroll to the document's end, then resize the window as it stands, as a browser
 *  says the viewport changed, and return where the reader stood and how far the page
 *  could scroll before, and a frame after the margin's next pass. */
export async function placeAcrossResizePass(): Promise<{
  before: Place;
  after: Place;
}> {
  window.scrollTo(0, document.documentElement.scrollHeight);
  await frame();
  const before = place();
  const laidOut = new Promise((done) =>
    document.addEventListener(PASS, done, { once: true }),
  );
  window.dispatchEvent(new Event("resize"));
  await laidOut;
  await frame();
  return { before, after: place() };
}
