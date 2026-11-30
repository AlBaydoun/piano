/**
 * The pitch detector and note tracker, tested against signals built in code
 * rather than recordings: a pure tone, a piano-like tone whose fundamental is
 * weaker than its overtones (as on a real low piano string), noise, and
 * silence. If it cannot get these right it has no chance with a microphone.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { detectPitch, frequencyToNote, NoteTracker, rootMeanSquare, SILENCE_RMS } from '../src/pitch.js';
import { midiToFrequency } from '../src/theory.js';

const RATE = 48000;
const SIZE = 4096;

function sine(frequency, { amplitude = 0.4, length = SIZE } = {}) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = amplitude * Math.sin(2 * Math.PI * frequency * i / RATE);
  return out;
}

/**
 * Something closer to a piano string: a stack of partials, slightly sharp as
 * they climb (real strings are stiff), with the fundamental quieter than the
 * second partial — which is what makes low piano notes hard to track.
 */
function piano(frequency, { amplitude = 0.3, length = SIZE, weakFundamental = false } = {}) {
  const partials = [
    [1, weakFundamental ? 0.35 : 1],
    [2, 0.8], [3, 0.55], [4, 0.4], [5, 0.25], [6, 0.18], [7, 0.1],
  ];
  const out = new Float32Array(length);
  for (const [n, gain] of partials) {
    const f = frequency * n * Math.sqrt(1 + 0.0004 * n * n);
    if (f > RATE / 2) continue;
    for (let i = 0; i < length; i += 1) out[i] += amplitude * gain * Math.sin(2 * Math.PI * f * i / RATE + n);
  }
  return out;
}

function noise(amplitude = 0.3, length = SIZE, seed = 7) {
  let state = seed;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out[i] = amplitude * ((state / 2 ** 32) * 2 - 1);
  }
  return out;
}

const cents = (detected, expected) => 1200 * Math.log2(detected / expected);

test('a pure tone is found to within a few cents across the piano', () => {
  for (const midi of [33, 40, 48, 57, 60, 69, 76, 84, 96]) {
    const expected = midiToFrequency(midi);
    const reading = detectPitch(sine(expected), RATE);
    assert.ok(reading, `nothing detected at MIDI ${midi}`);
    assert.ok(Math.abs(cents(reading.frequency, expected)) < 5,
      `MIDI ${midi}: heard ${reading.frequency.toFixed(2)} Hz for ${expected.toFixed(2)} Hz`);
    assert.ok(reading.clarity > 0.9, `MIDI ${midi}: a pure tone came back unclear (${reading.clarity})`);
  }
});

test('a piano-like tone is the right note, not one of its overtones', () => {
  for (const midi of [40, 45, 52, 60, 64, 67, 72, 79, 88]) {
    const reading = detectPitch(piano(midiToFrequency(midi)), RATE);
    assert.ok(reading, `nothing detected at MIDI ${midi}`);
    assert.equal(Math.round(frequencyToNote(reading.frequency)), midi, `MIDI ${midi} heard as ${frequencyToNote(reading.frequency).toFixed(2)}`);
  }
});

test('a low string with a weak fundamental is not reported an octave out', () => {
  // The classic failure: the second partial is louder than the first, and a
  // naive detector reports the octave above.
  for (const midi of [36, 40, 43, 47]) {
    const reading = detectPitch(piano(midiToFrequency(midi), { weakFundamental: true }), RATE);
    assert.ok(reading, `nothing detected at MIDI ${midi}`);
    assert.equal(Math.round(frequencyToNote(reading.frequency)), midi, `MIDI ${midi} heard as ${frequencyToNote(reading.frequency).toFixed(2)}`);
  }
});

test('silence is silence', () => {
  assert.equal(detectPitch(new Float32Array(SIZE), RATE), null);
  assert.equal(detectPitch(sine(440, { amplitude: SILENCE_RMS / 4 }), RATE), null, 'a whisper was treated as a note');
});

test('noise is not mistaken for a note', () => {
  const reading = detectPitch(noise(), RATE);
  assert.ok(reading === null || reading.clarity < 0.5, `noise came back as ${reading?.frequency} Hz, clarity ${reading?.clarity}`);
});

test('frequencies map to MIDI notes', () => {
  assert.equal(frequencyToNote(440), 69);
  assert.equal(Math.round(frequencyToNote(261.63)), 60);
  assert.ok(Math.abs(frequencyToNote(27.5) - 21) < 1e-9);
  assert.ok(rootMeanSquare(sine(440, { amplitude: 1 })) > 0.7);
});

// -- the note tracker -------------------------------------------------------

const heard = (midi, rms = 0.1) => ({ frequency: midiToFrequency(midi), clarity: 0.95, rms });
const run = (tracker, readings) => readings.flatMap((reading) => tracker.push(reading));

test('a note starts only once it has held for a few readings', () => {
  const tracker = new NoteTracker({ confirmFrames: 3 });
  assert.deepEqual(tracker.push(heard(60)), []);
  assert.deepEqual(tracker.push(heard(60)), []);
  assert.deepEqual(tracker.push(heard(60)), [{ type: 'on', midi: 60 }]);
  assert.deepEqual(tracker.push(heard(60)), [], 'a held note was reported again');
});

test('a single stray reading never becomes a note', () => {
  const tracker = new NoteTracker({ confirmFrames: 3 });
  const events = run(tracker, [heard(60), heard(61), heard(60), null, heard(64), null]);
  assert.deepEqual(events, []);
});

test('a note ends after a run of silence, not on one dropped reading', () => {
  const tracker = new NoteTracker({ confirmFrames: 2, releaseFrames: 3 });
  run(tracker, [heard(60), heard(60)]);
  assert.deepEqual(run(tracker, [null, heard(60, 0.09), null, null]), [], 'one dropout ended the note');
  assert.deepEqual(tracker.push(null), [{ type: 'off', midi: 60 }]);
});

test('moving to another key ends the first note and starts the second', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const events = run(tracker, [heard(60), heard(60), heard(62), heard(62), heard(64), heard(64)]);
  assert.deepEqual(events, [
    { type: 'on', midi: 60 },
    { type: 'off', midi: 60 }, { type: 'on', midi: 62 },
    { type: 'off', midi: 62 }, { type: 'on', midi: 64 },
  ]);
});

test('playing the same key again counts as a new note', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  // Struck, decaying, then struck again: the level jumps back up.
  const events = run(tracker, [
    heard(60, 0.2), heard(60, 0.2), heard(60, 0.15), heard(60, 0.1), heard(60, 0.07), heard(60, 0.2),
  ]);
  assert.deepEqual(events, [
    { type: 'on', midi: 60 },
    { type: 'off', midi: 60 }, { type: 'on', midi: 60 },
  ]);
});

test('a re-strike spread across two readings is still caught', () => {
  // Overlapping windows: the new blow shows up as a half-step and then a
  // full one, and neither is a big jump on its own.
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const events = run(tracker, [
    heard(69, 0.2), heard(69, 0.2), heard(69, 0.16), heard(69, 0.13), heard(69, 0.11),
    heard(69, 0.16), heard(69, 0.21),
  ]);
  assert.deepEqual(events, [
    { type: 'on', midi: 69 },
    { type: 'off', midi: 69 }, { type: 'on', midi: 69 },
  ]);
});

test('a muddled reading at the moment of a re-strike does not hide it', () => {
  // The window holds the old note and the new one with a phase jump between
  // them: loud, but not clearly pitched. That reading must not become the
  // baseline the next one is compared with.
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const muddle = { frequency: 440, clarity: 0.4, rms: 0.17 };
  const events = run(tracker, [
    heard(69, 0.2), heard(69, 0.2), heard(69, 0.14), heard(69, 0.1), heard(69, 0.08), muddle, heard(69, 0.21),
  ]);
  assert.deepEqual(events, [
    { type: 'on', midi: 69 },
    { type: 'off', midi: 69 }, { type: 'on', midi: 69 },
  ]);
});

test('a note that sounds again after dying to silence is a new strike', () => {
  const tracker = new NoteTracker({ confirmFrames: 2, releaseFrames: 4 });
  const events = run(tracker, [heard(64, 0.2), heard(64, 0.2), heard(64, 0.1), heard(64, 0.05), null, heard(64, 0.2)]);
  assert.deepEqual(events, [
    { type: 'on', midi: 64 },
    { type: 'off', midi: 64 }, { type: 'on', midi: 64 },
  ]);
});

test('a steady decay with one unclear reading in it is still one note', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const blip = { frequency: 300, clarity: 0.3, rms: 0.12 };
  const events = run(tracker, [heard(60, 0.2), heard(60, 0.2), heard(60, 0.17), blip, heard(60, 0.13), heard(60, 0.11), heard(60, 0.09)]);
  assert.deepEqual(events, [{ type: 'on', midi: 60 }]);
});

test('the attack climbing is not mistaken for a second strike', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const events = run(tracker, [heard(60, 0.02), heard(60, 0.04), heard(60, 0.09), heard(60, 0.14), heard(60, 0.12)]);
  assert.deepEqual(events, [{ type: 'on', midi: 60 }]);
});

test('a pitch between two keys is ignored', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  const quarterTone = { frequency: midiToFrequency(60) * 2 ** (0.5 / 12), clarity: 0.95, rms: 0.1 };
  assert.deepEqual(run(tracker, [quarterTone, quarterTone, quarterTone]), []);
});

test('stopping lets go of whatever is sounding', () => {
  const tracker = new NoteTracker({ confirmFrames: 2 });
  run(tracker, [heard(67), heard(67)]);
  assert.deepEqual(tracker.reset(), [{ type: 'off', midi: 67 }]);
  assert.deepEqual(tracker.reset(), [], 'reset twice released twice');
});
