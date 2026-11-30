/**
 * Today's practice.
 *
 * Fifty-six lessons, twenty-seven pieces and five drills is a lot to face
 * with no idea where to start. This picks three things for today — something
 * to learn, something to practise, something to play — from where the learner
 * actually is, and says why it picked each one.
 *
 * The plan is fixed for the day once made. That is deliberate: if it
 * recalculated as you worked, finishing the lesson would swap in the next one
 * and you would never see the tick.
 *
 * No DOM, no language, no storage. The home page supplies the progress and
 * keeps the plan; everything here is a pure function of its arguments.
 */

import { DRILLS } from './drills.js';

/** The drill that does most for each unit of the course. */
export const UNIT_DRILL = {
  foundations: 'note-reading',
  'first-contact': 'note-reading',
  rhythm: 'rhythm',
  treble: 'note-reading',
  bass: 'note-reading',
  accidentals: 'key-signatures',
  scales: 'key-signatures',
  chords: 'chord-recognition',
  together: 'rhythm',
  technique: 'ear-intervals',
  expression: 'ear-intervals',
  beyond: 'chord-recognition',
};

/** Roughly how long each part of the session takes. */
export const MINUTES = { learn: 6, practise: 4, play: 5 };

/** Answers in a drill that count as having practised it today. */
export const DRILL_ROUND = 10;

/** Below this a drill is worth targeting, once there are enough answers to judge. */
const WEAK_ACCURACY = 0.8;
const ENOUGH_ANSWERS = 10;
/** A piece played at least this well is learned rather than still in progress. */
const POLISHED = 0.9;

/**
 * Which song level fits how far through the course the learner is: the first
 * quarter of the units plays level-one pieces, and so on up to four.
 */
export function levelForUnit(unitIndex, unitCount) {
  return Math.min(4, 1 + Math.floor((unitIndex / unitCount) * 4));
}

/**
 * Build today's plan.
 *
 * @param {object} input
 * @param {Array<{id:string, unit:string}>} input.lessons  in course order
 * @param {Array<{id:string}>} input.units                 in course order
 * @param {Array<{id:string, level:number}>} input.songs   repertoire only
 * @param {string[]} input.drills                          drill ids
 * @param {{lessons:object, drills:object, songs:object}} input.progress
 * @param {number} input.day  a day number, so ties break differently from day to day
 * @returns {Array<object>} three items: learn, practise, play
 */
export function buildPlan({ lessons, units, songs, drills, progress, day }) {
  const nextLesson = lessons.find((lesson) => !progress.lessons[lesson.id]?.completed);
  const unitId = nextLesson?.unit ?? units[units.length - 1].id;
  const unitIndex = Math.max(0, units.findIndex((unit) => unit.id === unitId));

  const learn = nextLesson
    ? { kind: 'learn', id: nextLesson.id, unit: unitId, reason: 'next', href: `#/lesson/${nextLesson.id}` }
    // Everything learned: the open-ended thing left is playing by chords.
    : { kind: 'learn', id: 'workshop', unit: unitId, reason: 'courseDone', href: '#/workshop' };

  return [
    learn,
    pickDrill({ drills, progress, unitId, day }),
    pickSong({ songs, progress, level: levelForUnit(unitIndex, units.length), day }),
  ];
}

function pickDrill({ drills, progress, unitId, day }) {
  const record = (id) => progress.drills[id] ?? { attempts: 0, correct: 0, lastPlayed: 0 };
  const item = (id, reason, extra = {}) => ({
    kind: 'practise', id, unit: unitId, reason, href: drillHref(id), baseline: record(id).attempts, ...extra,
  });

  // What the current unit needs, if it has never been tried.
  const relevant = UNIT_DRILL[unitId];
  if (relevant && drills.includes(relevant) && record(relevant).attempts === 0) return item(relevant, 'untried');

  // Otherwise the weakest drill with enough answers to judge it.
  const weak = drills
    .map((id) => ({ id, ...record(id) }))
    .filter((entry) => entry.attempts >= ENOUGH_ANSWERS && entry.correct / entry.attempts < WEAK_ACCURACY)
    .sort((a, b) => a.correct / a.attempts - b.correct / b.attempts)[0];
  if (weak) return item(weak.id, 'weak', { accuracy: weak.correct / weak.attempts });

  // Otherwise whatever has gone longest untouched, so nothing goes rusty.
  const stalest = rotate(drills, day)
    .map((id) => ({ id, lastPlayed: record(id).lastPlayed }))
    .sort((a, b) => a.lastPlayed - b.lastPlayed)[0];
  return item(stalest.id, 'keepSharp');
}

function pickSong({ songs, progress, level, day }) {
  const record = (id) => progress.songs[id] ?? { timesPlayed: 0, bestAccuracy: 0, lastPlayed: 0 };
  const item = (song, reason, extra = {}) => ({
    kind: 'play', id: song.id, reason, href: `#/song/${song.id}`, baseline: record(song.id).timesPlayed, ...extra,
  });
  const reachable = songs.filter((song) => song.level <= level);
  const pool = reachable.length ? reachable : songs;

  // Something new, as close to the learner's level as there is.
  const unplayed = pool.filter((song) => record(song.id).timesPlayed === 0);
  if (unplayed.length) {
    const top = Math.max(...unplayed.map((song) => song.level));
    return item(rotate(unplayed.filter((song) => song.level === top), day)[0], 'new');
  }

  // Otherwise the least-finished piece.
  const unfinished = pool
    .filter((song) => record(song.id).bestAccuracy < POLISHED)
    .sort((a, b) => record(a.id).bestAccuracy - record(b.id).bestAccuracy)[0];
  if (unfinished) return item(unfinished, 'polish', { accuracy: record(unfinished.id).bestAccuracy });

  // Otherwise the one played longest ago, to keep it in the fingers.
  const oldest = rotate(pool, day).sort((a, b) => record(a.id).lastPlayed - record(b.id).lastPlayed)[0];
  return item(oldest, 'revisit');
}

/**
 * Whether a plan item has been done.
 *
 * A lesson is done once completed. A drill is done after a round of answers
 * since the plan was made, and a piece after one more play-through — both
 * measured from the counts saved with the plan, which is what lets "today"
 * mean today rather than "ever".
 */
export function isDone(item, progress) {
  if (item.kind === 'learn') return item.id !== 'workshop' && Boolean(progress.lessons[item.id]?.completed);
  if (item.kind === 'practise') return (progress.drills[item.id]?.attempts ?? 0) >= item.baseline + DRILL_ROUND;
  if (item.kind === 'play') return (progress.songs[item.id]?.timesPlayed ?? 0) > item.baseline;
  return false;
}

/** The local date as YYYY-MM-DD, which is what makes a plan "today's". */
export function dateKey(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A whole number that changes once a day, for breaking ties. */
export function dayNumber(date = new Date()) {
  return Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86_400_000);
}

function drillHref(id) {
  return `#${DRILLS.find((drill) => drill.id === id)?.path ?? '/practice'}`;
}

/** The list started at a point that moves on by one each day. */
function rotate(list, day) {
  if (!list.length) return list;
  const start = ((day % list.length) + list.length) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}
