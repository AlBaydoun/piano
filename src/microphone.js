/**
 * Microphone input: an acoustic piano as an input device.
 *
 * Listens through the microphone, finds the pitch of what it hears, and
 * reports notes exactly as a MIDI keyboard would, so every lesson, drill and
 * song that waits for a note works on a real piano with no cable.
 */

import { detectPitch, NoteTracker } from './pitch.js';

/** How often to look at the signal. Twenty-five times a second is plenty to follow a melody. */
const POLL_MS = 40;
/** Samples per look: about 85 ms at 48 kHz, enough for two cycles of the lowest note we try for. */
const BUFFER = 4096;

export class MicrophoneInput {
  /**
   * @param {object} options
   * @param {(event: {type: 'on'|'off', midi: number, latency: number}) => void} options.onNote
   * @param {(midi: number) => boolean} [options.isOwnSound]
   *   true when the app itself has just played that note through the
   *   speakers, so the microphone hearing it is an echo, not the player
   */
  constructor({ onNote, isOwnSound = () => false }) {
    this.onNote = onNote;
    this.isOwnSound = isOwnSound;
    this.tracker = new NoteTracker({ confirmFrames: 2, releaseFrames: 4 });
    this.stream = null;
    this.timer = 0;
    this.suppressed = new Set();
    /** The most recent input level, 0–1, for a meter. */
    this.level = 0;
    this.error = null;
  }

  get active() {
    return this.stream !== null;
  }

  /**
   * Ask for the microphone and start listening.
   * @param {AudioContext} ctx
   * @returns {Promise<boolean>} whether it is now listening
   */
  async start(ctx) {
    if (this.active) return true;
    this.error = null;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = 'unsupported';
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Every one of these is tuned for speech and quietly wrecks music:
          // echo cancellation and noise suppression eat sustained tones, and
          // automatic gain pumps the level that restrike detection relies on.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (error) {
      this.error = error?.name === 'NotAllowedError' ? 'denied' : 'unavailable';
      return false;
    }

    this.ctx = ctx;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = BUFFER;
    this.source.connect(this.analyser);
    this.buffer = new Float32Array(BUFFER);
    this.timer = setInterval(() => this._listen(), POLL_MS);
    return true;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    for (const event of this.tracker.reset()) this._report(event);
    this.source?.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.level = 0;
    this.suppressed.clear();
  }

  _listen() {
    this.analyser.getFloatTimeDomainData(this.buffer);
    const reading = detectPitch(this.buffer, this.ctx.sampleRate);
    this.level = Math.min(1, (reading?.rms ?? 0) * 8);
    for (const event of this.tracker.push(reading)) this._report(event);
  }

  _report(event) {
    // The app's own sound coming back in through the microphone is not the
    // player. Swallow it — and its matching release, so nothing is left
    // hanging on the keyboard.
    if (event.type === 'on' && this.isOwnSound(event.midi)) {
      this.suppressed.add(event.midi);
      return;
    }
    if (event.type === 'off' && this.suppressed.delete(event.midi)) return;

    // A note is only confirmed a couple of readings after it began, so say how
    // long ago it really started; the rhythm drill uses this to judge timing
    // fairly instead of marking every microphone note late.
    const latency = (this.tracker.confirmFrames * POLL_MS + (BUFFER / 2 / this.ctx.sampleRate) * 1000) / 1000;
    this.onNote({ ...event, latency: event.type === 'on' ? latency : 0 });
  }
}
