// Says what the chosen size comes to on the phone, and what it costs in lines shown.
const host = () => document.getElementById("code-look");
const LINES = 11;

function draw() {
  const read = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
  const type = Number(read("type-size"));
  const spacing = Number(read("line-spacing"));
  const width = document.getElementById("video").getBoundingClientRect().width;
  const onPhone = (type * width) / 1920;
  const fits = Math.min(LINES, Math.floor((1080 - 40) / (type * spacing) + 0.001));
  document.getElementById("fit-type").textContent = `${onPhone.toFixed(1)} px type on the phone`;
  document.getElementById("fit-lines").textContent = `${fits} of ${LINES} lines fit`;
}

const resized = new ResizeObserver(draw);
const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  resized.observe(document.getElementById("video"));
  draw();
});
