/**
 * Song workshop: the chords and grooves that popular music is made of.
 *
 * Pick a progression, a key and an accompaniment pattern, and the app plays it
 * while showing you exactly which keys each hand is on and why. Change the
 * groove without changing the chords and you hear the same four chords turn
 * from a ballad into a Latin track — which is the lesson.
 *
 * Then it is your turn: the app keeps the bass going and you play the chords,
 * each one lit on the keyboard as it comes round and judged as it ends.
 */

import { h, select, segmented, richText } from '../ui.js';
import { i18n, t } from '../i18n.js';
import { PROGRESSIONS, STYLES, getProgression, getStyle, renderGroove, scoreChord } from '../data/grooves.js';
import { KEY_SIGNATURES, keySignatureFor, nameToMidi } from '../theory.js';

const KEYS = Object.keys(KEY_SIGNATURES);

export function render(app) {
  let progressionId = 'four-chords';
  let styleId = 'ballad';
  let keyName = 'C';
  let hands = 'both';
  let mode = 'listen'; // or 'play': the app plays the bass, you play the chords
  let groove = null;
  let run = null;

  const chart = h('div.chart');
  const recipe = h('div.recipe');
  const status = h('p.workshop__status', { role: 'status', 'aria-live': 'polite' });
  const playButton = h('button.btn.btn--primary', { type: 'button', onclick: () => (run ? stop() : play()) }, t('workshop.play'));
  const yourTurnHint = h('p.workshop__hint', { hidden: true }, t('workshop.yourTurnHint'));

  // In your-turn mode the app only ever plays the left hand, so the choice of
  // hands is put away rather than left there doing nothing.
  const handsControl = segmented({
    label: t('workshop.hands'),
    value: hands,
    options: [
      { value: 'both', label: t('workshop.handsBoth') },
      { value: 'left', label: t('workshop.handsLeft') },
      { value: 'right', label: t('workshop.handsRight') },
    ],
    onChange: (value) => { hands = value; rebuild(); },
  });

  const page = h('div.page', null,
    h('header.page__header', null,
      h('h1.page__title', null, t('workshop.title')),
      h('p.page__lede', null, t('workshop.lede'))),

    h('div.workshop__controls', null,
      segmented({
        label: t('workshop.mode'),
        value: mode,
        options: [
          { value: 'listen', label: t('workshop.modeListen') },
          { value: 'play', label: t('workshop.modeYourTurn') },
        ],
        onChange: (value) => { mode = value; rebuild(); },
      }),
      select({
        label: t('workshop.progression'),
        value: progressionId,
        options: PROGRESSIONS.map((entry) => ({ value: entry.id, label: t(`workshop.progressions.${entry.id}.name`) })),
        onChange: (value) => { progressionId = value; rebuild(); },
      }),
      select({
        label: t('workshop.key'),
        value: keyName,
        options: KEYS.map((value) => ({ value, label: i18n.keyName(value, 'major') })),
        onChange: (value) => { keyName = value; rebuild(); },
      }),
      select({
        label: t('workshop.style'),
        value: styleId,
        options: STYLES.map((entry) => ({ value: entry.id, label: t(`workshop.styles.${entry.id}.name`) })),
        onChange: (value) => { styleId = value; rebuild(); },
      }),
      handsControl,
      playButton,
    ),

    yourTurnHint,
    chart,
    status,
    recipe,

    h('section.card.workshop__method', null,
      h('h2.card__title', null, t('workshop.methodTitle')),
      h('div.prose', null, ...t('workshop.method').map((line) => h('p', null, richText(line)))),
    ),
  );

  // -- building ------------------------------------------------------------

  function rebuild() {
    stop();
    status.textContent = '';
    const progression = getProgression(progressionId);
    const style = getStyle(styleId);
    groove = renderGroove({
      progression,
      tonic: nameToMidi(`${keyName}4`),
      style,
      hands: mode === 'play' ? 'left' : hands,
    });
    handsControl.hidden = mode === 'play';
    yourTurnHint.hidden = mode !== 'play';
    playButton.textContent = t(mode === 'play' ? 'workshop.start' : 'workshop.play');
    drawChart(progression);
    drawRecipe(progression, style);
    app.keyboard.ensureVisible(groove.notes.map((note) => note.midi));
  }

  /**
   * Which way to spell the black keys. Flat-side keys are written with flats,
   * and a numeral carrying its own flat — the borrowed chords that give minor
   * progressions their colour — is always written that way whatever the key.
   */
  function spelling(chord, progression) {
    return { flats: chord.offset < 0 || keySignatureFor(keyName, progression.mode) < 0 };
  }

  function drawChart(progression) {
    chart.replaceChildren(...groove.chords.map((chord) => {
      const how = spelling(chord, progression);
      return h('div.chart__cell', { dataset: { index: String(chord.index) } },
        h('span.chart__roman', null, chord.label),
        h('span.chart__symbol', null, i18n.chordSymbol(chord.root, chord.type, how)),
        h('span.chart__notes', null, chord.voicing.map((midi) => app.noteName(midi, how)).join(' ')),
        h('span.chart__bass', null, t('workshop.bassNote', {
          note: app.noteName(chord.bass, { ...how, octave: true }),
        })),
        h('span.chart__verdict', { 'aria-live': 'polite' }));
    }));
  }

  function drawRecipe(progression, style) {
    recipe.replaceChildren(
      h('section.card', null,
        h('h2.card__title', null, t(`workshop.progressions.${progression.id}.name`)),
        h('p.card__body', null, richText(t(`workshop.progressions.${progression.id}.about`)))),
      h('section.card', null,
        h('h2.card__title', null, t(`workshop.styles.${style.id}.name`)),
        h('p.card__body', null, richText(t(`workshop.styles.${style.id}.about`))),
        h('dl.recipe__hands', null,
          h('dt', null, t('workshop.leftHand')),
          h('dd', null, t(`workshop.styles.${style.id}.left`)),
          h('dt', null, t('workshop.rightHand')),
          h('dd', null, t(`workshop.styles.${style.id}.right`)))),
    );
  }

  // -- playing -------------------------------------------------------------

  // Notes are scheduled a little ahead of time rather than all at once: the
  // engine keeps one voice per pitch, so handing it a whole loop up front
  // would have later repeats of a note cancel earlier ones before they sound.
  const LOOKAHEAD = 0.25;
  const SCHEDULE_EVERY = 25;

  function secondsPerBeat() {
    return 60 / app.metronome.tempo;
  }

  async function play() {
    stop();
    await app.engine.resume();
    const spb = secondsPerBeat();
    const now = app.engine.ctx.currentTime;
    // Your turn starts with a bar of clicks, so the first chord does not
    // ambush you; listening just starts.
    const countIn = mode === 'play' ? groove.beatsPerBar : 0;
    run = {
      spb,
      countIn,
      start: now + 0.2 + countIn * spb,
      loop: groove.totalBeats * spb,
      pass: 0,
      next: 0, // index of the next note in the current pass
      marked: new Set(),
      frame: 0,
      timer: 0,
      // Your turn only: what the player struck, and how far the judging has got.
      played: [],
      judged: { pass: 0, index: 0 },
      round: [],
      currentIndex: -1,
    };
    for (let beat = 0; beat < countIn; beat += 1) {
      app.clickTrack.click(now + 0.2 + beat * spb, { accented: beat === 0, countIn: true });
    }
    if (mode === 'play') {
      run.unsubscribe = app.onNote((event) => {
        if (event.type !== 'on' || !run) return;
        run.played.push({ midi: event.midi, beat: (event.time - run.start) / run.spb });
      });
      for (const cell of chart.children) setVerdict(cell, null);
    }
    playButton.textContent = t('workshop.stop');
    status.textContent = t(mode === 'play' ? 'workshop.yourTurnPlaying' : 'workshop.playing');
    run.timer = setInterval(schedule, SCHEDULE_EVERY);
    schedule();
    tick();
  }

  /** Hand the engine every note that starts within the look-ahead window. */
  function schedule() {
    if (!run) return;
    const ctx = app.engine.ctx;
    const horizon = ctx.currentTime + LOOKAHEAD;

    while (run.next < groove.notes.length) {
      const note = groove.notes[run.next];
      const when = run.start + run.pass * run.loop + note.beat * run.spb;
      if (when > horizon) return;
      app.engine.noteOn(note.midi, {
        when,
        velocity: note.hand === 'left' ? 0.5 : 0.72,
        source: 'playback',
      });
      const release = when + Math.max(0.12, note.duration * run.spb * 0.9);
      setTimeout(() => app.engine.noteOff(note.midi, { source: 'playback' }),
        Math.max(0, (release - ctx.currentTime) * 1000));
      run.next += 1;
    }

    // Round again.
    run.pass += 1;
    run.next = 0;
  }

  /**
   * One frame: light up the chord we are in and the keys that matter — the
   * ones sounding when you are listening, the ones to play on your turn —
   * and judge any chord of yours that has just finished.
   */
  function tick() {
    if (!run) return;
    const elapsed = app.engine.ctx.currentTime - run.start;
    if (elapsed < 0) {
      // Counting in.
      const remaining = Math.ceil(-elapsed / run.spb);
      if (run.countIn) status.textContent = t('workshop.countIn', { n: Math.min(run.countIn, remaining) });
    } else {
      if (run.countIn && elapsed < run.spb) status.textContent = t('workshop.yourTurnPlaying');
      const beat = ((elapsed % run.loop) + run.loop) % run.loop / run.spb;
      const current = groove.chords.find((chord) => beat >= chord.beat && beat < chord.beat + chord.beats);
      for (const cell of chart.children) {
        const isCurrent = Number(cell.dataset.index) === current?.index;
        // A chord's old verdict is cleared as it comes round again, so what
        // is on screen while you play it is the instruction, not last time's mark.
        if (mode === 'play' && isCurrent && run.currentIndex !== current.index) setVerdict(cell, null);
        cell.classList.toggle('is-current', isCurrent);
      }
      if (current) run.currentIndex = current.index;

      const lit = new Set();
      if (mode === 'play') {
        for (const midi of current?.voicing ?? []) lit.add(midi);
      } else {
        for (const note of groove.notes) {
          if (beat >= note.beat && beat < note.beat + note.duration) lit.add(note.midi);
        }
      }
      for (const midi of run.marked) if (!lit.has(midi)) app.keyboard.unmark(midi, 'target');
      for (const midi of lit) if (!run.marked.has(midi)) app.keyboard.mark(midi, 'target');
      run.marked = lit;

      if (mode === 'play') judge(elapsed / run.spb);
    }
    run.frame = requestAnimationFrame(tick);
  }

  /**
   * Judge every chord whose time is up. A chord's window opens a quarter of a
   * beat before its downbeat and closes a quarter-beat before the next one:
   * a chord struck fractionally early still counts for the bar it was meant
   * for, rather than as a wrong note at the end of the bar before.
   */
  const EARLY = 0.25;

  function judge(beatsSoFar) {
    const total = groove.totalBeats;
    for (;;) {
      const { pass, index } = run.judged;
      const chord = groove.chords[index];
      const opens = pass * total + chord.beat - EARLY;
      const closes = opens + chord.beats;
      if (beatsSoFar < closes) return;

      const played = run.played.filter((note) => note.beat >= opens && note.beat < closes).map((note) => note.midi);
      const result = scoreChord(chord.voicing, played);
      setVerdict(chart.children[index], result.verdict);
      run.round.push(result.verdict);
      run.played = run.played.filter((note) => note.beat >= closes);

      if (index === groove.chords.length - 1) {
        const right = run.round.filter((verdict) => verdict === 'right').length;
        status.textContent = right === run.round.length
          ? t('workshop.roundPerfect', { n: pass + 1 })
          : t('workshop.round', { n: pass + 1, right, total: run.round.length });
        run.round = [];
        run.judged = { pass: pass + 1, index: 0 };
      } else {
        run.judged = { pass, index: index + 1 };
      }
    }
  }

  function setVerdict(cell, verdict) {
    if (!cell) return;
    cell.classList.remove('is-right', 'is-close', 'is-missed');
    const label = cell.querySelector('.chart__verdict');
    if (!verdict) { label.textContent = ''; return; }
    cell.classList.add(`is-${verdict}`);
    label.textContent = t(`workshop.verdicts.${verdict}`);
  }

  function stop() {
    if (!run) return;
    cancelAnimationFrame(run.frame);
    clearInterval(run.timer);
    run.unsubscribe?.();
    run = null;
    app.engine.allNotesOff();
    app.keyboard.clearMarks('target');
    for (const cell of chart.children) cell.classList.remove('is-current');
    playButton.textContent = t(mode === 'play' ? 'workshop.start' : 'workshop.play');
    // The verdicts stay up after stopping: they are what you stopped to look at.
    if (mode !== 'play') status.textContent = '';
  }

  app.setView(page, { title: t('workshop.title') });
  rebuild();

  return () => {
    stop();
    app.keyboard.clearMarks('target');
  };
}
