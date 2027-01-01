import { routes } from './routes.js';
import { drawMap } from './map.js';

const weights = ['hills', 'traffic', 'signals', 'lighting'];
let previewId = null;
let showAll = true;
let previousWeights = '';
let previousMap = '';

const get = (id) => document.getElementById(id);
const icons = {
  'i-bike': '<circle cx="5.5" cy="16.5" r="4"/><circle cx="18.5" cy="16.5" r="4"/><path d="m5.5 16.5 4-8 3.5 8H5.5m7.5 0 3-6m2.5 6-3.6-11H18M7 8.5h5"/>',
  'i-clock': '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  'i-arrow': '<path d="M4 12h15m-6-6 6 6-6 6"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const swatch = (route) => `<span class="route-swatch" style="--route:${route.color}" aria-hidden="true"></span>`;

function rank(values) {
  const penalty = (route) =>
    values.hills * route.hills / 100 +
    values.traffic * route.traffic / 3 +
    values.signals * route.signals / 12 +
    values.lighting * (100 - route.lighting) / 60;

  return [...routes].sort((a, b) => penalty(a) - penalty(b) || a.km - b.km);
}

function drawRouteList(ranked, selected) {
  const list = get('route-list');
  const best = ranked[0];
  for (const [index, route] of ranked.entries()) {
    const id = `route-${route.id}`;
    let button = get(id);
    if (!button) {
      button = document.createElement('button');
      button.id = id;
      button.className = 'route-row';
      button.type = 'button';
      button.dataset.route = route.id;
      button.innerHTML = `
        <span class="route-line">${swatch(route)}<span><strong>${route.name}</strong><small></small></span></span>
        <span class="row-metric" aria-label="${route.hills} metres climbing">${route.hills} m</span>
        <span class="row-metric" aria-label="${route.traffic} kilometres on busy roads">${route.traffic.toFixed(1)} km</span>
        <span class="row-metric" aria-label="${route.signals} traffic signals">${route.signals}</span>
        <span class="row-metric" aria-label="${route.lighting} percent lit">${route.lighting}%</span>`;
    }
    const row = button.querySelector('small');
    const label = route === best ? 'Best match' : `${route.km.toFixed(1)} km · ${route.minutes} min`;
    if (row.textContent !== label) row.textContent = label;
    button.setAttribute('aria-pressed', String(route === selected));
    if (list.children[index] !== button) list.insertBefore(button, list.children[index] ?? null);
  }
}

function draw() {
  const host = get('commute');
  if (!host) return;
  const values = Object.fromEntries(weights.map(key => {
    const input = get(key);
    const value = Number(host.getAttribute(`data-lf-playground-field-${key}`) ?? input.value);
    input.style.setProperty('--fill', `${value * 20}%`);
    get('weights').querySelector(`[data-weight="${key}"]`).value = value;
    return [key, value];
  }));
  const weightSignature = JSON.stringify(values);
  if (previousWeights && weightSignature !== previousWeights) previewId = null;
  previousWeights = weightSignature;

  const ranked = rank(values);
  const best = ranked[0];
  const selected = routes.find(item => item.id === previewId) ?? best;
  const art = get('city-art');
  const mapSignature = `${selected.id}/${showAll}`;
  if (previousMap !== mapSignature || !art.firstElementChild) {
    drawMap(art, selected, showAll);
    previousMap = mapSignature;
  }
  const caption = get('map-caption');
  const viewSignature = `${selected.id}/${best.id}`;
  if (caption.dataset.view !== viewSignature) {
    caption.dataset.view = viewSignature;
    caption.innerHTML = `
      <span class="caption-icon">${icon('i-bike')}</span>
      <div><span class="caption-label">${selected === best ? 'Best match' : 'Route preview'}</span><strong class="caption-name">${selected.name}</strong></div>
      <div class="caption-metrics"><span>${selected.km.toFixed(1)} km</span><span>${icon('i-clock')} ${selected.minutes} min</span></div>`;
    get('city-map-desc').textContent = `${selected.name} is highlighted between Foundry Works in the southwest and Juniper Court in the northeast.`;
    get('route-detail').innerHTML = `
      <div class="route-line">${swatch(selected)} ${selected.name}</div>
      <p>${selected.description}</p>
      <ol class="detail-streets" style="--route:${selected.color}" aria-label="Streets in riding order">${selected.streets.map((street, index) =>
        `<li id="street-${selected.id}-${index + 1}">${street}</li>`).join('')}</ol>
      <a class="detail-link" href="#route-map">View on map ${icon('i-arrow')}</a>`;
  }
  drawRouteList(ranked, selected);
  get('all-routes').setAttribute('aria-pressed', String(showAll));
  get('follow-best').hidden = selected === best;

  const offline = location.protocol === 'file:';
  get('send-weights').disabled = offline;
  const status = offline ? 'Open the live Leaf page to send your weights.'
    : host.hasAttribute('data-lf-playground-chosen') && get('send-weights').getAttribute('aria-pressed') === 'true'
      ? 'Weights sent for your future bike trips.'
      : 'Share your priorities for future bike trips.';
  if (get('send-status').textContent !== status) get('send-status').textContent = status;
}

const observer = new MutationObserver(draw);
document.addEventListener('lf-page-interface', () => {
  observer.disconnect();
  observer.observe(get('commute'), { attributes: true, attributeFilter: [
    ...weights.map(key => `data-lf-playground-field-${key}`),
    'data-lf-playground-chosen',
  ] });
  observer.observe(get('send-weights'), { attributes: true, attributeFilter: ['aria-pressed'] });
  draw();
});

document.body.addEventListener('click', (event) => {
  const row = event.target.closest('button[data-route]');
  if (row) {
    previewId = row.dataset.route;
  } else if (event.target.closest('#follow-best')) {
    previewId = null;
  } else if (event.target.closest('#all-routes')) {
    showAll = !showAll;
  } else {
    return;
  }
  draw();
});

draw();
