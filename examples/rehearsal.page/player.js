import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
/* The choir's sound, made in the page from the engraved notes: each voice is a small
 * section of detuned sources through the resonances of a sung "ah", into a room. One
 * player for the page, so a new stretch stops the last. */

// The resonances of each voice's "ah", the last being the ring that carries a choir.
const VOWEL = {
  S: [850, 1250, 2950],
  A: [780, 1180, 2800],
  T: [650, 1080, 2650],
  B: [600, 1020, 2450],
};
const RESONANCE = [0.6, 0.42, 0.3];
const PAN = { S: -0.45, A: 0.2, T: -0.15, B: 0.45 };
const LEVEL = { S: 1.02, A: 1.24, T: 1.3, B: 1.42 };

let context = null;
let room = null;
let stopNow = null;

function hall(ctx) {
  const seconds = 1.9;
  const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length;
      low += (Math.random() * 2 - 1 - low) * (0.5 - 0.4 * t);
      data[i] = low * (1 - t) ** 3;
    }
  }
  const wet = ctx.createConvolver();
  wet.buffer = buffer;
  const out = ctx.createGain();
  out.gain.value = 0.8;
  const level = ctx.createDynamicsCompressor();
  level.threshold.value = -14;
  level.ratio.value = 3;
  const send = ctx.createGain();
  send.gain.value = 0.32;
  send.connect(wet).connect(out);
  out.connect(level).connect(ctx.destination);
  return { dry: out, send };
}

function section(ctx, voice, out) {
  const input = ctx.createGain();
  const body = ctx.createBiquadFilter();
  body.type = "lowpass";
  body.frequency.value = 1500;
  body.Q.value = 0.4;
  const mix = ctx.createGain();
  mix.gain.value = LEVEL[voice];
  input.connect(body).connect(mix);
  VOWEL[voice].forEach((frequency, i) => {
    const format = ctx.createBiquadFilter();
    format.type = "bandpass";
    format.frequency.value = frequency;
    format.Q.value = i === 2 ? 4 : 5;
    const level = ctx.createGain();
    level.gain.value = RESONANCE[i];
    input.connect(format).connect(level).connect(mix);
  });
  const place = ctx.createStereoPanner();
  place.pan.value = PAN[voice];
  mix.connect(place);
  place.connect(out.dry);
  place.connect(out.send);
  return input;
}

const hertz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/* One note of a section. Within a phrase it hands over to the next as that one rises, so
 * the line is sung through; before a breath it closes by itself. */
function sing(ctx, into, { midi, at, length, breath }) {
  const envelope = ctx.createGain();
  const rise = Math.min(0.08, length / 3);
  const close = breath ? Math.min(0.2, length / 3) : 0.02;
  const tail = breath ? 0.05 : 0.09;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(0.16, at + rise);
  envelope.gain.setValueAtTime(0.16, at + length - close);
  envelope.gain.linearRampToValueAtTime(0, at + length + tail);
  envelope.connect(into);
  const sway = ctx.createOscillator();
  sway.frequency.value = 4.8 + (midi % 5) * 0.12;
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(0, at);
  depth.gain.linearRampToValueAtTime(5, at + Math.min(length, 0.7));
  sway.connect(depth);
  const sources = [
    ["sawtooth", -6, 0.32],
    ["sawtooth", 5, 0.32],
    ["triangle", 0, 0.6],
  ].map(([type, detune, level]) => {
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.value = hertz(midi);
    source.detune.value = detune;
    depth.connect(source.detune);
    const gain = ctx.createGain();
    gain.gain.value = level;
    source.connect(gain).connect(envelope);
    return source;
  });
  for (const source of [...sources, sway]) {
    source.start(at);
    source.stop(at + length + tail + 0.02);
  }
}

export function stop() {
  stopNow?.();
}

// A tick of the beat, dry and small, as a conductor taps a stand.
function tap(ctx, into, { at, strong }) {
  const envelope = ctx.createGain();
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(strong ? 0.22 : 0.13, at + 0.003);
  envelope.gain.exponentialRampToValueAtTime(0.0005, at + 0.07);
  const source = ctx.createOscillator();
  source.type = "triangle";
  source.frequency.value = strong ? 1250 : 940;
  source.connect(envelope).connect(into);
  source.start(at);
  source.stop(at + 0.08);
}

function begin(plan, length, frame, ended, taps = []) {
  stop();
  context ??= new AudioContext();
  room ??= hall(context);
  context.resume();
  const master = context.createGain();
  master.connect(room.dry);
  const send = context.createGain();
  master.connect(send);
  send.connect(room.send);
  const sections = {};
  const start = context.currentTime + 0.08;
  for (const note of plan) {
    const { voice } = note;
    sections[voice] ??= section(context, voice, { dry: master, send });
    sing(context, sections[voice], { ...note, at: start + note.at });
  }
  for (const beat of taps) tap(context, master, { ...beat, at: start + beat.at });
  let request = 0;
  const over = (whole = false) => {
    if (stopNow !== over) return;
    stopNow = null;
    cancelAnimation(request);
    clearTimeout(timer);
    const now = context.currentTime;
    master.gain.setValueAtTime(1, now);
    master.gain.linearRampToValueAtTime(0, now + 0.08);
    setTimeout(() => master.disconnect(), 2200);
    frame(null);
    ended(whole);
  };
  const tick = () => {
    frame(Math.max(0, context.currentTime - start));
    request = nextAnimation(tick);
  };
  const timer = setTimeout(() => over(true), (length + 0.25) * 1000);
  stopNow = over;
  tick();
}

/** Sings `notes` ([voice, bar, onset, length, midi, ids, breath], in crotchets) from
 *  `start` to `end` at `tempo` crotchets a minute, for the voices in `heard`. A bar is
 *  counted in, in beats of `pulse` crotchets, and the count goes on wherever none of those
 *  voices is singing, so that a rest can be felt. Each of `holds` ([from, to, times]) is a
 *  pause, stretched so many times. `frame` is told the crotchet being sung on each frame,
 *  with the beat's number during the count, and `ended` whether it was sung to its end. */
export function play(what) {
  const { notes, bars, holds, pulse, start, end, tempo, heard, frame, ended } = what;
  const beat = 60 / tempo;
  const paused = (until) =>
    holds.reduce(
      (sum, [at, till, times]) =>
        sum + Math.max(0, Math.min(until, till) - Math.max(start, at)) * (times - 1),
      0,
    );
  const seconds = (at) => (at - start + paused(at)) * beat;
  // The crotchet being sung so many seconds in: the way back through the pauses.
  const crotchet = (now) => {
    let [low, high] = [start, end];
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (seconds(middle) < now) low = middle;
      else high = middle;
    }
    return low;
  };
  const sung = notes.flatMap(([voice, , at, length, midi, , breath]) => {
    const from = Math.max(at, start);
    // A phrase ends early enough to breathe before the next.
    const to = Math.min(at + length - (breath ? Math.min(0.35, length / 4) : 0), end);
    return heard.includes(voice) && to - from > 0.01
      ? [{ voice, midi, from, to, breath }]
      : [];
  });
  // An upbeat takes its place at the end of the bar that is counted.
  const full = Math.max(...bars.slice(0, 3).map(([, , length]) => length));
  const [, , first] = bars.findLast(([, onset]) => onset <= start + 0.001);
  const upbeat = first < full - 0.01 && start < full ? first : 0;
  const lead = full - upbeat < full * 0.6 ? 2 * full - upbeat : full - upbeat;
  const beats = Math.round(full / pulse);
  const counted = Array.from({ length: Math.round(lead / pulse) }, (_, i) => ({
    at: i * pulse * beat,
    strong: i % beats === 0,
  }));
  const before = lead * beat;
  const rests = bars.flatMap(([, onset, length]) =>
    Array.from({ length: Math.round(length / pulse) }, (_, i) => ({
      on: onset + i * pulse,
      strong: i === 0 && length > full - 0.01,
    })).filter(
      ({ on }) =>
        on >= start - 0.001 &&
        on < end - 0.001 &&
        !sung.some(({ from, to }) => from <= on + 0.01 && to > on + 0.05),
    ),
  );
  begin(
    sung.map(({ from, to, ...note }) => ({
      ...note,
      at: before + seconds(from),
      length: seconds(to) - seconds(from),
    })),
    before + seconds(end),
    (now) => {
      if (now === null) frame(null);
      else if (now < before) frame(start, 1 + (Math.floor(now / beat / pulse) % beats));
      else frame(crotchet(now - before));
    },
    ended,
    [
      ...counted,
      ...rests.map(({ on, strong }) => ({ at: before + seconds(on), strong })),
    ],
  );
}

/** Gives the first notes one after another from the bottom, then holds them. */
export function give(notes, ended) {
  const step = 0.55;
  const whole = notes.length * step + 1.6;
  begin(
    notes.map(({ voice, midi }, i) => ({
      voice,
      midi,
      at: i * step,
      length: whole - i * step,
    })),
    whole,
    () => {},
    ended,
  );
}
