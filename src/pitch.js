/**
 * Hearing a real piano.
 *
 * Two pieces, both free of audio and DOM so they can be tested with signals
 * built in code: a pitch detector that turns a buffer of samples into a
 * frequency, and a note tracker that turns a stream of those readings into
 * note-on and note-off events — the same events a MIDI keyboard sends.
 *
 * This hears one note at a time. That covers every lesson that asks for a
 * single note, the sight-reading drill, and the right hand of a song in wait
 * mode. It does not hear chords: separating several notes out of one
 * microphone signal is a much harder problem, and getting it half right would
 * be worse than saying plainly that it is not attempted.
 */

/** Below this, a buffer is treated as silence rather than as a quiet note. */
export const SILENCE_RMS = 0.006;

/**
 * Estimate the fundamental frequency of a buffer with the YIN method
 * (de Cheveigné & Kawahara, 2002).
 *
 * YIN looks for the lag at which the signal best matches a shifted copy of
 * itself. Its two refinements over plain autocorrelation are what make it
 * suit a piano: normalising by the running mean stops it preferring tiny lags,
 * and taking the *first* lag that clears a threshold, rather than the best one
 * overall, avoids the classic error of reporting a note an octave too low —
 * a piano's strong upper partials make the period two cycles long look nearly
 * as good as the true one.
 *
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {object} [options]
 * @param {number} [options.minFrequency]  lowest pitch to look for
 * @param {number} [options.maxFrequency]  highest
 * @param {number} [options.threshold]     how good a match has to be
 * @returns {{frequency: number, clarity: number, rms: number} | null}
 */
export function detectPitch(samples, sampleRate, {
  minFrequency = 40,
  maxFrequency = 4200,
  threshold = 0.12,
} = {}) {
  const rms = rootMeanSquare(samples);
  if (rms < SILENCE_RMS) return null;

  const window = Math.floor(samples.length / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const maxLag = Math.min(window, Math.ceil(sampleRate / minFrequency));
  if (maxLag <= minLag + 2) return null;

  // Step 1: the difference function.
  const diff = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let i = 0; i < window; i += 1) {
      const delta = samples[i] - samples[i + lag];
      sum += delta * delta;
    }
    diff[lag] = sum;
  }

  // Step 2: cumulative mean normalised difference.
  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    running += diff[lag];
    cmnd[lag] = running === 0 ? 1 : (diff[lag] * lag) / running;
  }

  // Step 3: the first lag under the threshold, then down to the bottom of its dip.
  let lag = -1;
  for (let candidate = minLag; candidate <= maxLag; candidate += 1) {
    if (cmnd[candidate] < threshold) {
      while (candidate + 1 <= maxLag && cmnd[candidate + 1] < cmnd[candidate]) candidate += 1;
      lag = candidate;
      break;
    }
  }
  if (lag === -1) return null;

  // Step 4: parabolic interpolation, so the answer is not limited to whole samples.
  let refined = lag;
  if (lag > 1 && lag < maxLag) {
    const a = cmnd[lag - 1];
    const b = cmnd[lag];
    const c = cmnd[lag + 1];
    const denominator = a - 2 * b + c;
    if (denominator !== 0) refined = lag + (a - c) / (2 * denominator);
  }

  return { frequency: sampleRate / refined, clarity: 1 - cmnd[lag], rms };
}

export function rootMeanSquare(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/** A frequency as a (fractional) MIDI note number. */
export function frequencyToNote(frequency, tuning = 440) {
  return 69 + 12 * Math.log2(frequency / tuning);
}

/**
 * Turn frame-by-frame readings into notes.
 *
 * A single reading is not to be trusted — the first few milliseconds of a
 * piano note are hammer noise, and pitch trackers flicker — so a note only
 * starts once the same pitch has been heard several frames running, and only
 * stops after a run of silence or once a different pitch has settled.
 *
 * A piano note never gets louder after it is struck, so a jump in level on the
 * note already sounding means the key was played again. That is how "play C
 * four times" comes out as four notes and not one long one. The jump is
 * measured from the quietest of the last few readings rather than from the
 * last one: a listening window overlaps its neighbour, so a single strike
 * arrives spread over two readings, neither of which jumps far on its own.
 */
export class NoteTracker {
  /**
   * @param {object} [options]
   * @param {number} [options.confirmFrames]  readings needed to accept a note
   * @param {number} [options.releaseFrames]  silent readings before letting go
   * @param {number} [options.minClarity]     how periodic the signal must be
   * @param {number} [options.restrike]       level jump that counts as replaying
   * @param {number} [options.maxCents]       how far off a semitone still counts
   */
  constructor({ confirmFrames = 3, releaseFrames = 4, minClarity = 0.82, restrike = 1.7, maxCents = 40 } = {}) {
    Object.assign(this, { confirmFrames, releaseFrames, minClarity, restrike, maxCents });
    this.current = null; // the note we have reported as sounding
    this.candidate = null;
    this.candidateFrames = 0;
    this.quietFrames = 0;
    this.recent = []; // the last few levels of the sounding note
    this.peakRms = 0;
    this.sinceOnset = 0;
  }

  /**
   * Feed one reading.
   * @param {{frequency:number, clarity:number, rms:number} | null} reading
   * @returns {Array<{type:'on'|'off', midi:number}>} what happened, if anything
   */
  push(reading) {
    const events = [];
    const note = this._noteFrom(reading);
    const rms = reading?.rms ?? 0;

    if (note === null) {
      this.candidate = null;
      this.candidateFrames = 0;
      // True silence lowers the baseline, so a note that sounds again after
      // dying away reads as a fresh strike. An unclear reading does not: at
      // the moment of a re-strike the window holds the old note and the new
      // one with a phase jump between them, and that muddle must not be
      // allowed to raise the baseline and hide the jump that follows.
      if (reading === null) this._remember(0);
      if (this.current !== null) {
        this.quietFrames += 1;
        if (this.quietFrames >= this.releaseFrames) events.push(this._release());
      }
      return events;
    }

    this.quietFrames = 0;

    if (note === this.current) {
      this.sinceOnset += 1;
      const baseline = this.recent.length ? Math.min(...this.recent) : Infinity;
      // The first few readings of a note are still the attack climbing, so a
      // rise there is the same blow, not another one.
      if (this.sinceOnset > 2 && rms > baseline * this.restrike && rms > this.peakRms * 0.6) {
        events.push({ type: 'off', midi: note }, { type: 'on', midi: note });
        this.sinceOnset = 0;
        this.peakRms = rms;
        this.recent = [];
      } else {
        this.peakRms = Math.max(this.peakRms, rms);
      }
      this._remember(rms);
      this.candidate = null;
      this.candidateFrames = 0;
      return events;
    }

    // A different pitch: it has to hold before we believe it.
    if (note === this.candidate) this.candidateFrames += 1;
    else { this.candidate = note; this.candidateFrames = 1; }

    if (this.candidateFrames >= this.confirmFrames) {
      if (this.current !== null) events.push(this._release());
      this.current = note;
      this.peakRms = rms;
      this.sinceOnset = 0;
      this.recent = [];
      this.candidate = null;
      this.candidateFrames = 0;
      events.push({ type: 'on', midi: note });
    }
    return events;
  }

  _remember(rms) {
    this.recent.push(rms);
    if (this.recent.length > 3) this.recent.shift();
  }

  /** Let go of anything sounding, for when listening stops. */
  reset() {
    const events = this.current === null ? [] : [this._release()];
    this.candidate = null;
    this.candidateFrames = 0;
    this.quietFrames = 0;
    this.recent = [];
    this.peakRms = 0;
    return events;
  }

  _release() {
    const event = { type: 'off', midi: this.current };
    this.current = null;
    this.quietFrames = 0;
    this.peakRms = 0;
    return event;
  }

  _noteFrom(reading) {
    if (!reading || reading.clarity < this.minClarity) return null;
    const exact = frequencyToNote(reading.frequency);
    const midi = Math.round(exact);
    // A pitch far between two keys is not a piano note; it is noise or a voice.
    if (Math.abs(exact - midi) * 100 > this.maxCents) return null;
    if (midi < 21 || midi > 108) return null;
    return midi;
  }
}
