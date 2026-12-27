/* The sun and the moon over the coast: when each day breaks and ends, and the moon's
 * place and light, which is what pulls the tides about. The sun follows NOAA's solar
 * equations, good to a minute at these latitudes; the moon a dozen terms of Meeus, good
 * to a few minutes. */
import { DAY, HOUR } from "./clock.js";

const RAD = Math.PI / 180;
const turn = (d) => ((d % 360) + 360) % 360;
const half = (d) => turn(d + 180) - 180;

function sun(ms) {
  const c = (ms / DAY + 2440587.5 - 2451545) / 36525;
  const mean = 280.46646 + c * (36000.76983 + c * 0.0003032);
  const anomaly = (357.52911 + c * (35999.05029 - 0.0001537 * c)) * RAD;
  const eccentric = 0.016708634 - c * 0.000042037;
  const centre =
    Math.sin(anomaly) * (1.914602 - c * 0.004817) +
    Math.sin(2 * anomaly) * (0.019993 - 0.000101 * c) +
    Math.sin(3 * anomaly) * 0.000289;
  const node = (125.04 - 1934.136 * c) * RAD;
  const longitude = (mean + centre - 0.00569 - 0.00478 * Math.sin(node)) * RAD;
  const tilt = (23.439291 - 0.0130042 * c + 0.00256 * Math.cos(node)) * RAD;
  const y = Math.tan(tilt / 2) ** 2;
  const l = mean * RAD;
  // Minutes by which a sundial runs ahead of the clock.
  const ahead =
    (4 / RAD) *
    (y * Math.sin(2 * l) -
      2 * eccentric * Math.sin(anomaly) +
      4 * eccentric * y * Math.sin(anomaly) * Math.cos(2 * l) -
      0.5 * y * y * Math.sin(4 * l) -
      1.25 * eccentric * eccentric * Math.sin(2 * anomaly));
  return {
    longitude: longitude / RAD,
    declination: Math.asin(Math.sin(tilt) * Math.sin(longitude)),
    ahead,
  };
}

/** The day whose noon is nearest `ms`: first light and dusk (the sun 6° down), sunrise
 *  and sunset, as instants. */
export function dayAt(ms, lat, lng) {
  const midnight = Math.round((ms + (lng / 15) * HOUR - DAY / 2) / DAY) * DAY;
  const noonFor = (at) =>
    midnight + DAY / 2 - (lng / 15) * HOUR - sun(at).ahead * 60_000;
  const crossing = (altitude, side) => {
    let at = noonFor(midnight + DAY / 2);
    for (let i = 0; i < 3; i++) {
      const d = sun(at).declination;
      const cos =
        (Math.sin(altitude * RAD) - Math.sin(lat * RAD) * Math.sin(d)) /
        (Math.cos(lat * RAD) * Math.cos(d));
      at = noonFor(at) + ((side * Math.acos(cos)) / RAD / 15) * HOUR;
    }
    return at;
  };
  return {
    dawn: crossing(-6, -1),
    sunrise: crossing(-0.833, -1),
    sunset: crossing(-0.833, 1),
    dusk: crossing(-6, 1),
  };
}

function moon(ms) {
  const d = ms / DAY + 2440587.5 - 2451545;
  const l = 218.3164477 + 13.17639648 * d;
  const e = (297.8501921 + 12.19074912 * d) * RAD;
  const m = (357.5291092 + 0.98560028 * d) * RAD;
  const a = (134.9633964 + 13.06499295 * d) * RAD;
  const f = (93.272095 + 13.22935024 * d) * RAD;
  const longitude =
    l +
    6.289 * Math.sin(a) +
    1.274 * Math.sin(2 * e - a) +
    0.658 * Math.sin(2 * e) +
    0.214 * Math.sin(2 * a) -
    0.185 * Math.sin(m) -
    0.114 * Math.sin(2 * f) +
    0.059 * Math.sin(2 * e - 2 * a) +
    0.057 * Math.sin(2 * e - m - a) +
    0.053 * Math.sin(2 * e + a);
  const latitude =
    5.128 * Math.sin(f) + 0.281 * Math.sin(a + f) + 0.278 * Math.sin(a - f);
  const tilt = 23.439 * RAD;
  const x = longitude * RAD;
  const y = latitude * RAD;
  const ascension =
    Math.atan2(
      Math.sin(x) * Math.cos(tilt) - Math.tan(y) * Math.sin(tilt),
      Math.cos(x),
    ) / RAD;
  return { longitude, ascension, sidereal: 280.46061837 + 360.98564736629 * d };
}

/** Each time the moon stands highest between two instants, and how far round its month
 *  it is then: 0 new, 0.5 full. */
export function moons(from, to, lng) {
  const passes = [];
  const angle = (ms) => {
    const { ascension, sidereal } = moon(ms);
    return half(sidereal + lng - ascension);
  };
  let at = from;
  for (let i = 0; i < 4; i++) at -= (angle(at) / 14.492) * HOUR;
  while (at < from) at += 24.84 * HOUR;
  for (; at < to; at += 24.84 * HOUR) {
    for (let i = 0; i < 3; i++) at -= (angle(at) / 14.492) * HOUR;
    passes.push({ ms: at, phase: turn(moon(at).longitude - sun(at).longitude) / 360 });
  }
  return passes;
}
