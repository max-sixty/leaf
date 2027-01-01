import { routes } from './routes.js';

const river = 'M469 -24 C492 48 465 91 440 128 C406 169 416 206 392 243 C370 275 335 281 329 318 C322 356 313 385 288 415 C278 430 273 443 273 462';

const northPark = 'M13 8H276L267 53 224 66 176 51 151 66 92 59 12 68Z';
const southPark = 'M376 334 411 372 458 367 494 377 565 369 624 385 638 438H323L349 401Z';
const campus = 'M618 19H766V93L743 84 702 51 666 55 618 47Z';

function path(d, stroke, width, extra = '') {
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
}

function streets() {
  const areas = [
    { x: -24, y: -12, width: 542, height: 443, cols: [30,44,38,49,32,47,53,37,43,45,37,40,47], rows: [25,38,42,40,40,46,33,44,41,43,37,36], transform: 'rotate(-8 210 224)' },
    { x: 319, y: -12, width: 491, height: 470, cols: [38,47,33,48,35,49,41,45,36,41,48,40,40], rows: [30,36,32,40,45,34,47,45,38,43,42,40], transform: 'rotate(10 588 214)' },
  ];
  return areas.map((area, side) => {
    let y = area.y;
    const walls = [];
    const blocks = [];
    for (const height of area.rows) {
      let x = area.x;
      for (const width of area.cols) {
        const index = blocks.length;
        const tint = ['#dedfd3', '#e4e3d7', '#eeecdf', '#e4e5d8', '#e8e6da'][((index * 13) ^ (index >>> 2)) % 5];
        blocks.push(`<rect x="${x + 2.6}" y="${y + 2.6}" width="${width - 5.2}" height="${height - 5.2}" rx="2" fill="${tint}"/>`);
        if (index % 6 === 0) {
          blocks.push(`<rect x="${x + 8}" y="${y + 7}" width="${width * .35}" height="${height * .28}" rx="1" fill="#d5d9cb" opacity=".68"/>`);
        }
        x += width;
      }
      walls.push(`M${area.x} ${y}h${area.width}`);
      y += height;
    }
    let x = area.x;
    for (const width of area.cols) {
      walls.push(`M${x} ${area.y}v${area.height}`);
      x += width;
    }
    return `<g clip-path="url(#street-side-${side})"><g transform="${area.transform}">${blocks.join('')}${path(walls.join(' '), '#fffdf3', 3.8)}</g></g>`;
  }).join('');
}

function parkTexture() {
  return Array.from({length: 105}, (_, i) => {
    const x = (i * 73.17) % 780;
    const y = (i * 31.48) % 440;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${1.4 + (i % 5) * .43}" fill="${i % 2 ? '#a9c09a' : '#b6c9a2'}"/>`;
  }).join('');
}

function pin(id, x, y, text, left = false) {
  return `<g id="pin-${id}" transform="translate(${x} ${y})">
    <circle r="12" fill="#234936" stroke="#fffdf3" stroke-width="3"/>
    <path d="${id === 'work' ? 'M-5 -2h10v7h-10z M-2 -2v-3h4v3' : 'M-5 0 0-5 5 0 M-3-1v6h6v-6'}" fill="none" stroke="#faffef" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="${left ? -93 : 15}" y="-11" width="78" height="23" rx="5" fill="#fffdf5" stroke="#bac7b6"/>
    <text class="marker-copy" x="${left ? -54 : 54}" y="5" text-anchor="middle">${text}</text>
  </g>`;
}

function trace(route, highlight = false) {
  return `<g id="map-${route.id}" class="${highlight ? 'route-highlight' : 'route-alt'}" style="--route:${route.color}">
    <path class="route-case" d="${route.d}"/><path class="route-paint" d="${route.d}"/>
  </g>`;
}

export function drawMap(host, selected, showAll) {
  if (!host.firstElementChild) {
    host.innerHTML = `
      <defs>
        <clipPath id="street-side-0"><path d="M0 0H455L415 160 360 248 312 275 269 440H0Z"/></clipPath>
        <clipPath id="street-side-1"><path d="M445 0H780V440H242L306 356 354 260 402 220Z"/></clipPath>
        <clipPath id="park-clip"><path d="${northPark} ${southPark} ${campus}"/></clipPath>
        <pattern id="field-pattern" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M1 4h1m2-3h1" stroke="#b4c6a8" stroke-width=".7"/></pattern>
      </defs>
      <rect width="780" height="440" fill="#e8eadb"/>
      ${streets()}
      <path id="parks" d="${northPark} ${southPark} ${campus}" fill="#d5e1c9" stroke="#c7d7bc" stroke-width="1"/>
      <g clip-path="url(#park-clip)">
        <rect width="780" height="440" fill="url(#field-pattern)" opacity=".58"/>
        ${parkTexture()}
        ${path('M27 60 Q65 27 111 36 T191 33 T246 34 M18 42 Q72 13 121 22 T234 22 M400 437 Q411 405 455 398 T538 400 T624 427 M444 430 Q513 408 597 434 M655 41 Q710 17 761 60', '#f3f5dc', 2, 'stroke-dasharray="3 4"')}
      </g>
      <g id="river-wren">
        ${path(river, '#c7dbc6', 54)}
        ${path(river, '#a9ccc5', 43)}
        ${path(river, '#bcdad5', 32)}
        ${path(river, '#d0e6e0', 23, 'opacity=".64"')}
        <text class="water-label" x="414" y="217" transform="rotate(-68 414 217)">River Wren</text>
      </g>
      <g id="primary-streets">
        ${routes.map(route => path(route.d, '#bfc8b8', 11, 'stroke-linecap="round" stroke-linejoin="round"')).join('')}
        ${routes.map(route => path(route.d, '#fffdf1', 8, 'stroke-linecap="round" stroke-linejoin="round"')).join('')}
        ${path('M0 185H91 Q115 185 121 202L147 248M536 34H603 Q622 34 622 55V95 M521 361H710 Q723 361 743 374 M0 386H67 M205 197H317 Q341 197 349 215L363 240 M658 245V349 M217 75V153 M783 290H711 M99 29V75', '#fffdf1', 5)}
      </g>
      <g id="map-lines"></g>
      <g aria-hidden="true">
        <text class="district" id="district-hill" x="100" y="52">BRIAR HILL</text>
        <text class="district" id="district-market" x="218" y="168">OLD MARKET</text>
        <text class="district" id="district-east" x="591" y="47">JUNIPER</text>
        <text class="district" id="district-foundry" x="99" y="319">FOUNDRY</text>
        <text class="district" id="district-meadow" x="471" y="395">SOUTH MEADOW</text>
        <text class="street" x="294" y="149">Market Avenue</text>
        <text class="street" x="362" y="232">Lock Bridge</text>
        <text class="street" x="286" y="342">Willow Bridge</text>
        <text class="street" x="509" y="166">Alder St</text>
        <text class="street" x="507" y="279">Lantern Ave</text>
        <text class="street" x="181" y="365">Foundry Ln</text>
      </g>
      ${pin('work', 86, 352, 'Work')}
      ${pin('home', 700, 105, 'Home', true)}
      <g id="north-arrow" transform="translate(747 40)">
        <circle r="17" fill="#fffdf4" stroke="#c4cdbd"/>
        <path d="m0-7 5 12-5-3-5 3Z" fill="#294638"/>
        <text y="-20" text-anchor="middle" class="orient">N</text>
      </g>`;
  }
  const alternatives = showAll ? routes.filter(route => route !== selected).map(route => trace(route)).join('') : '';
  host.querySelector('#map-lines').innerHTML = '<rect width="780" height="440" fill="none" pointer-events="none"/>' + alternatives + trace(selected, true);
}
