/** Landing screen: what this is, where to start, and how you are doing. */

import { h, card, stat, templateNodes } from '../ui.js';
import { t } from '../i18n.js';
import { LESSONS, UNITS, lessonsInUnit } from '../data/lessons.js';
import { SONGS, repertoire } from '../data/songs.js';
import { PROGRESSIONS, STYLES } from '../data/grooves.js';
import { DRILL_IDS } from '../data/drills.js';
import { buildPlan, isDone, dateKey, dayNumber, MINUTES } from '../data/plan.js';

const FEATURES = ['lessons', 'songs', 'workshop', 'practice', 'reference', 'freeplay'];
const FEATURE_PATHS = {
  lessons: '/lessons', songs: '/songs', workshop: '/workshop', practice: '/practice',
  reference: '/reference', freeplay: '/freeplay',
};

export function render(app) {
  const { progress } = app;
  const nextLesson = LESSONS.find((lesson) => !progress.isLessonComplete(lesson.id)) ?? LESSONS[0];
  const done = progress.completedLessonCount;
  const started = done > 0 || progress.data.practiceSeconds > 0;

  const featureMeta = {
    lessons: t('home.features.lessons.meta', { lessons: LESSONS.length, units: UNITS.length }),
    songs: t('home.features.songs.meta', { count: SONGS.length }),
    workshop: t('home.features.workshop.meta', { progressions: PROGRESSIONS.length, styles: STYLES.length }),
    practice: t('home.features.practice.meta'),
    reference: t('home.features.reference.meta'),
    freeplay: t('home.features.freeplay.meta'),
  };

  // Offered only when the browser has said the app can be installed, and kept
  // in step if it changes its mind while the page is open.
  const installButton = h('button.btn.btn--ghost.btn--large', {
    type: 'button',
    hidden: !app.canInstall,
    onclick: () => app.install(),
  }, t('install.button'));
  const stopWatchingInstall = app.onInstallChange((can) => { installButton.hidden = !can; });

  // Safari never offers an install prompt; it has to be done from the Share
  // menu, which nobody finds unless told.
  const onAppleTouch = /iP(hone|ad|od)/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosHint = onAppleTouch && !app.isInstalled ? h('p.hero__hint', null, t('install.iosHint')) : null;

  // Someone arriving for the first time needs the pitch; someone coming back
  // opened the app to practise, so for them today's plan comes first.
  const hero = h('section.hero', null,
      h('p.hero__eyebrow', null, t('home.eyebrow')),
      h('h1.hero__title', null, t('home.title')),
      h('p.hero__lede', null, t('home.lede')),
      h('div.hero__actions', null,
        h('a.btn.btn--primary.btn--large', { href: `#/lesson/${nextLesson.id}` },
          started ? t('home.continueCourse') : t('home.startCourse')),
        h('a.btn.btn--ghost.btn--large', { href: '#/freeplay' }, t('home.justPlay')),
        installButton),
      iosHint,
      h('p.hero__hint', null, templateNodes('home.hint', {
        keys: h('span.keys', { dir: 'ltr' }, h('kbd', null, 'A'), '–', h('kbd', null, 'L')),
        space: h('kbd', null, 'Space'),
      })));
  const plan = todaysPlan(app);

  const page = h('div.page.page--home', null,
    ...(started ? [plan, hero] : [hero, plan]),

    started ? card(t('home.progressTitle'),
      h('div.stats', null,
        stat(`${app.i18n.number(done)}/${app.i18n.number(LESSONS.length)}`, t('stats.lessonsComplete')),
        stat(app.i18n.number(progress.streak), t('stats.dayStreak')),
        stat(app.duration(progress.data.practiceSeconds), t('stats.practiceTime')),
        stat(app.percent(progress.overallAccuracy), t('stats.drillAccuracy'))),
      h('a.card__link', { href: '#/progress' }, t('home.detailsLink'))) : null,

    h('section.grid.grid--features', null,
      FEATURES.map((key) => h('a.feature', { href: `#${FEATURE_PATHS[key]}` },
        h('h2.feature__title', null, t(`home.features.${key}.title`)),
        h('p.feature__blurb', null, t(`home.features.${key}.blurb`)),
        h('span.feature__meta', null, featureMeta[key])))),

    card(t('home.courseGlance'),
      h('ol.units', null, UNITS.map((unit, index) => {
        const lessons = lessonsInUnit(unit.id);
        const complete = lessons.filter((lesson) => progress.isLessonComplete(lesson.id)).length;
        return h('li.unit', { class: complete === lessons.length && lessons.length ? 'is-complete' : '' },
          h('span.unit__index', null, app.i18n.number(index + 1)),
          h('div.unit__body', null,
            h('h3.unit__title', null, t(`units.${unit.id}.title`)),
            h('p.unit__blurb', null, t(`units.${unit.id}.blurb`))),
          h('span.unit__count', null, `${app.i18n.number(complete)}/${app.i18n.number(lessons.length)}`));
      }))),

    h('section.note', null,
      h('h2.note__title', null, t('home.howItWorks')),
      h('p.prose', null, t('home.howItWorksBody')),
      h('p.prose', null, t('home.publicDomain'))),
  );

  app.setView(page, { title: t('app.tagline') });

  return () => stopWatchingInstall();
}

/**
 * Today's practice: three things, in order, with the reason for each.
 *
 * The plan is made once a day and kept, so that finishing an item ticks it
 * off instead of quietly replacing it with the next thing.
 */
function todaysPlan(app) {
  const { progress, settings } = app;
  const today = dateKey();
  let stored = settings.get('plan');
  if (!stored || stored.date !== today) {
    stored = {
      date: today,
      items: buildPlan({
        lessons: LESSONS,
        units: UNITS,
        songs: repertoire(),
        drills: DRILL_IDS,
        progress: progress.data,
        day: dayNumber(),
      }),
    };
    settings.set('plan', stored);
  }

  const items = stored.items;
  const done = items.map((item) => isDone(item, progress.data));
  const doneCount = done.filter(Boolean).length;
  const minutes = items.reduce((sum, item) => sum + MINUTES[item.kind], 0);

  const title = (item) => {
    if (item.kind === 'learn') return item.id === 'workshop' ? t('plan.workshopTitle') : t(`course.${item.id}.title`);
    if (item.kind === 'practise') return t(`practice.drills.${item.id}.title`);
    return t(`songs.${item.id}.title`);
  };
  const reason = (item) => t(`plan.reasons.${item.reason}`, {
    unit: t(`units.${item.unit}.title`),
    accuracy: item.accuracy === undefined ? '' : app.percent(item.accuracy),
  });

  return h('section.plan', { 'aria-labelledby': 'plan-title' },
    h('header.plan__header', null,
      h('div', null,
        h('h2.plan__title#plan-title', null, t('plan.title')),
        h('p.plan__meta', null, t('plan.duration', { minutes }))),
      h('span.plan__count', { class: doneCount === items.length ? 'is-complete' : '' },
        t('plan.progress', { done: doneCount, total: items.length }))),
    h('ol.plan__items', null, items.map((item, index) => h('li.plan__item', { class: done[index] ? 'is-done' : '' },
      h('a.plan__link', { href: item.href },
        h('span.plan__step', { 'aria-hidden': 'true' }, done[index] ? '✓' : app.i18n.number(index + 1)),
        h('span.plan__body', null,
          h('span.plan__kind', null, t(`plan.kinds.${item.kind}`)),
          h('span.plan__name', null, title(item)),
          h('span.plan__why', null, reason(item))),
        h('span.plan__state', null, done[index] ? t('plan.done') : t('plan.minutes', { minutes: MINUTES[item.kind] })))))),
    doneCount === items.length ? h('p.plan__finished', null, t('plan.allDone')) : null);
}
