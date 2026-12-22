const number = new Intl.NumberFormat("en-US");
const yLimit = 700;
const errorLimit = 0.1;
const annotations = {
  a1: [-2, 22], a2: [-6, 22], a4: [2, -15],
  b1: [2, 22], b2: [12, 22], b4: [2, -15],
  c1: [6, -15], c2: [-8, -15], c4: [0, -15],
};

let runs = new Map();
let selected = "a4";
let chart;
let plan;
let chartObserver;
let planObserver;

function readRuns() {
  return new Map(Array.from(document.querySelectorAll("tr[data-run]"), (row) => {
    const [config, workers, throughput, latency, errors] = Array.from(row.cells, (cell) => cell.textContent);
    return [row.dataset.run, {
      config, workers, throughput: Number(throughput), latency: Number(latency), errors,
      feasible: Number(latency) <= yLimit && Number(errors) <= errorLimit,
    }];
  }));
}

function drawChart() {
  if (!chart?.clientWidth || !runs.size) return;
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  const left = 51;
  const right = width - 18;
  const top = 29;
  const bottom = height - 46;
  const x = (value) => left + (value - 600) / 900 * (right - left);
  const y = (value) => bottom - value / 1600 * (bottom - top);
  const xTicks = width < 450 ? [600, 900, 1200, 1500] : [600, 750, 900, 1050, 1200, 1350, 1500];
  const yTicks = [0, 400, 800, 1200, 1600];
  const svg = chart.querySelector("svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.innerHTML = `
    <rect class="latency-area" x="${left}" y="${y(yLimit)}" width="${right - left}" height="${bottom - y(yLimit)}"/>
    ${yTicks.map((tick) => `<line class="grid-line" x1="${left}" x2="${right}" y1="${y(tick)}" y2="${y(tick)}"/>
      <text class="tick" x="${left - 8}" y="${y(tick) + 4}" text-anchor="end">${number.format(tick)}</text>`).join("")}
    ${xTicks.map((tick) => `<line class="grid-line" x1="${x(tick)}" x2="${x(tick)}" y1="${top}" y2="${bottom}"/>
      <text class="tick" x="${x(tick)}" y="${bottom + 19}" text-anchor="middle">${number.format(tick)}</text>`).join("")}
    <path class="axis-line" d="M${left} ${top}V${bottom}H${right}"/>
    <line class="threshold" x1="${left}" x2="${right}" y1="${y(yLimit)}" y2="${y(yLimit)}"/>
    <text class="axis-title" x="${left}" y="14">p99 latency (ms)</text>
    <text class="axis-title" x="${(left + right) / 2}" y="${height - 5}" text-anchor="middle">Throughput (requests/s)</text>`;

  for (const [id, run] of runs) {
    const point = chart.querySelector(`[data-point="${id}"]`);
    point.style.left = `${x(run.throughput)}px`;
    point.style.top = `${y(run.latency)}px`;
  }
}

function inspect(id) {
  const run = runs.get(id);
  if (!run) return;
  selected = id;
  document.getElementById("run-select").value = id;
  for (const point of chart.querySelectorAll("[data-point]")) {
    point.setAttribute("aria-pressed", String(point.dataset.point === id));
  }

  const details = document.getElementById("inspection-details");
  const failures = [];
  if (run.latency > yLimit) failures.push("p99 over 700 ms");
  if (Number(run.errors) > errorLimit) failures.push("errors over 0.1%");
  details.querySelector('[data-detail="config"]').textContent = run.config;
  details.querySelector('[data-detail="workers"]').textContent = run.workers;
  details.querySelector('[data-detail="throughput"]').innerHTML = `${number.format(run.throughput)} <small>req/s</small>`;
  details.querySelector('[data-detail="latency"]').innerHTML = `${number.format(run.latency)} <small>ms</small>`;
  details.querySelector('[data-detail="errors"]').textContent = `${run.errors}%`;
  const status = details.querySelector('[data-detail="status"]');
  status.textContent = run.feasible ? "Meets both screening limits" : failures.join(" · ");
  status.classList.toggle("outside", !run.feasible);
  for (const row of document.querySelectorAll("tr[data-run]")) {
    row.classList.toggle("inspected-row", row.dataset.run === id);
  }
}

function showPlanStatus() {
  const status = document.getElementById("plan-status");
  const choice = plan?.getAttribute("data-lf-playground-field-run");
  const recorded = plan?.hasAttribute("data-lf-playground-chosen");
  const edited = plan?.hasAttribute("data-lf-playground-edited");
  const message = recorded ? `Plan recorded for ${choice}.`
    : edited ? "The selection has changed. Record it to update your plan."
    : "No plan recorded yet.";
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle("recorded", Boolean(recorded));
}

function bindPage() {
  const nextChart = document.getElementById("scatter");
  if (!nextChart) return;
  runs = readRuns();
  chartObserver?.disconnect();
  chart = nextChart;
  chart.innerHTML = '<svg aria-hidden="true"></svg>';
  for (const [id, run] of runs) {
    const point = document.createElement("button");
    const [dx, dy] = annotations[id];
    point.type = "button";
    point.className = run.feasible ? "point" : "point outside";
    point.dataset.point = id;
    point.setAttribute("aria-label", `Configuration ${run.config}, ${run.workers} workers, ${run.throughput} requests per second, ${run.latency} milliseconds p99, ${run.errors} percent errors`);
    point.style.setProperty("--label-x", `${dx}px`);
    point.style.setProperty("--label-y", `${dy}px`);
    const caption = document.createElement("span");
    caption.textContent = `${run.config}·${run.workers}`;
    point.append(caption);
    chart.append(point);
  }
  inspect(selected);
  drawChart();
  chartObserver = new ResizeObserver(drawChart);
  chartObserver.observe(chart);

  planObserver?.disconnect();
  plan = document.getElementById("validation-plan");
  if (plan) {
    planObserver = new MutationObserver(showPlanStatus);
    planObserver.observe(plan, { attributes: true, attributeFilter: [
      "data-lf-playground-field-run", "data-lf-playground-chosen", "data-lf-playground-edited",
    ] });
    showPlanStatus();
  }
}

document.body.addEventListener("click", (event) => {
  const point = event.target.closest("#scatter [data-point]");
  if (point) inspect(point.dataset.point);
});

document.body.addEventListener("change", (event) => {
  if (event.target.id === "run-select") inspect(event.target.value);
});

document.addEventListener("lf-page-interface", bindPage);
bindPage();
