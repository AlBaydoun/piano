import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPlan, isDone, levelForUnit, dateKey, dayNumber, UNIT_DRILL, DRILL_ROUND } from '../src/data/plan.js';
import { LESSONS, UNITS } from '../src/data/lessons.js';
import { repertoire } from '../src/data/songs.js';
import { DRILL_IDS } from '../src/data/drills.js';

const empty = () => ({ lessons: {}, drills: {}, songs: {} });
const plan = (progress, day = 100) => buildPlan({
  lessons: LESSONS, units: UNITS, songs: repertoire(), drills: DRILL_IDS, progress, day,
});
const completeThrough = (count) => {
  const progress = empty();
  for (const lesson of LESSONS.slice(0, count)) progress.lessons[lesson.id] = { completed: true };
  return progress;
};

test('a new learner gets the first lesson, a drill for it, and an easy piece', () => {
  const [learn, practise, play] = plan(empty());
  assert.equal(learn.kind, 'learn');
  assert.equal(learn.id, LESSONS[0].id);
  assert.equal(learn.reason, 'next');
  assert.equal(practise.kind, 'practise');
  assert.equal(practise.id, UNIT_DRILL[LESSONS[0].unit]);
  assert.equal(practise.reason, 'untried');
  assert.equal(play.kind, 'play');
  assert.equal(play.reason, 'new');
  assert.equal(repertoire().find((s) => s.id === play.id).level, 1, 'a beginner was handed a hard piece');
});

test('the lesson is always the next one not yet done, in course order', () => {
  for (const done of [1, 7, 20, 40, LESSONS.length - 1]) {
    assert.equal(plan(completeThrough(done))[0].id, LESSONS[done].id, `after ${done} lessons`);
  }
});

test('a finished course points at the workshop', () => {
  const [learn] = plan(completeThrough(LESSONS.length));
  assert.equal(learn.id, 'workshop');
  assert.equal(learn.reason, 'courseDone');
  assert.equal(learn.href, '#/workshop');
});

test('the drill follows the unit the learner is in', () => {
  const firstRhythm = LESSONS.findIndex((lesson) => lesson.unit === 'rhythm');
  assert.equal(plan(completeThrough(firstRhythm))[1].id, 'rhythm');
  const firstChords = LESSONS.findIndex((lesson) => lesson.unit === 'chords');
  assert.equal(plan(completeThrough(firstChords))[1].id, 'chord-recognition');
});

test('once the unit\'s drill has been tried, the weakest drill comes first', () => {
  const progress = empty();
  progress.drills['note-reading'] = { attempts: 40, correct: 38, lastPlayed: 5 };
  progress.drills['ear-intervals'] = { attempts: 30, correct: 15, lastPlayed: 5 };
  progress.drills['chord-recognition'] = { attempts: 20, correct: 14, lastPlayed: 5 };
  const practise = plan(progress)[1];
  assert.equal(practise.id, 'ear-intervals');
  assert.equal(practise.reason, 'weak');
  assert.equal(practise.accuracy, 0.5);
});

test('a drill is not judged weak on a handful of answers', () => {
  const progress = empty();
  progress.drills['note-reading'] = { attempts: 20, correct: 20, lastPlayed: 9 };
  progress.drills['ear-intervals'] = { attempts: 3, correct: 0, lastPlayed: 9 };
  assert.notEqual(plan(progress)[1].reason, 'weak');
});

test('with nothing weak, the drill left longest gets its turn', () => {
  const progress = empty();
  DRILL_IDS.forEach((id, i) => { progress.drills[id] = { attempts: 50, correct: 49, lastPlayed: 1000 + i }; });
  progress.drills['key-signatures'].lastPlayed = 1;
  const practise = plan(progress)[1];
  assert.equal(practise.id, 'key-signatures');
  assert.equal(practise.reason, 'keepSharp');
});

test('pieces get harder as the course goes on', () => {
  assert.equal(levelForUnit(0, 12), 1);
  assert.equal(levelForUnit(4, 12), 2);
  assert.equal(levelForUnit(7, 12), 3);
  assert.equal(levelForUnit(11, 12), 4);
  const late = plan(completeThrough(LESSONS.length - 3))[2];
  assert.ok(repertoire().find((s) => s.id === late.id).level >= 3, 'an advanced learner was given a beginner piece');
});

test('when every reachable piece has been played, the least finished one comes back', () => {
  const progress = empty();
  for (const song of repertoire().filter((s) => s.level === 1)) {
    progress.songs[song.id] = { timesPlayed: 3, bestAccuracy: 0.95, lastPlayed: 50 };
  }
  const target = repertoire().find((s) => s.level === 1);
  progress.songs[target.id].bestAccuracy = 0.6;
  const play = plan(progress)[2];
  assert.equal(play.id, target.id);
  assert.equal(play.reason, 'polish');
  assert.equal(play.accuracy, 0.6);
});

test('the same day gives the same plan; a different day can differ', () => {
  assert.deepEqual(plan(empty(), 300), plan(empty(), 300));
  const plays = new Set(Array.from({ length: 10 }, (_, d) => plan(empty(), d)[2].id));
  assert.ok(plays.size > 1, 'the piece never changed from day to day');
});

test('a plan item is done by doing it today, not by having done it ever', () => {
  const progress = empty();
  progress.drills.rhythm = { attempts: 25, correct: 20, lastPlayed: 1 };
  progress.songs.twinkle = { timesPlayed: 2, bestAccuracy: 0.7, lastPlayed: 1 };
  const drill = { kind: 'practise', id: 'rhythm', baseline: 25 };
  const song = { kind: 'play', id: 'twinkle', baseline: 2 };
  assert.equal(isDone(drill, progress), false, 'answers from before the plan counted');
  assert.equal(isDone(song, progress), false, 'plays from before the plan counted');

  progress.drills.rhythm.attempts = 25 + DRILL_ROUND - 1;
  assert.equal(isDone(drill, progress), false);
  progress.drills.rhythm.attempts = 25 + DRILL_ROUND;
  assert.equal(isDone(drill, progress), true);
  progress.songs.twinkle.timesPlayed = 3;
  assert.equal(isDone(song, progress), true);

  const lesson = { kind: 'learn', id: 'f-instrument' };
  assert.equal(isDone(lesson, progress), false);
  progress.lessons['f-instrument'] = { completed: true };
  assert.equal(isDone(lesson, progress), true);
});

test('every plan item links somewhere real', () => {
  for (const done of [0, 10, 30, LESSONS.length]) {
    for (const item of plan(completeThrough(done))) {
      assert.match(item.href, /^#\/(lesson\/[\w-]+|practice\/\w+|song\/[\w-]+|workshop)$/, `odd link ${item.href}`);
    }
  }
});

test('dates are local calendar days', () => {
  assert.equal(dateKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(dayNumber(new Date(2026, 0, 5, 1)), dayNumber(new Date(2026, 0, 5, 23)));
  assert.equal(dayNumber(new Date(2026, 0, 6)) - dayNumber(new Date(2026, 0, 5)), 1);
});
