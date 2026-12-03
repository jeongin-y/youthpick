// 캘린더 화면(B). app.js에서 mountCalendar(container, { benefits }) 한 번만 호출하면 된다.

import { el } from '../ui/dom.js';
import { amountLabel, sourceLink } from '../ui/model.js';
import {
  createFavorites, groupBenefits, layoutWeek, monthWeeks, toEvents, toIcs, todayKST,
} from './core.js';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const MAX_LANES = 3;
const KIND_LABEL = { open: '모집 중', upcoming: '모집 예정', always: '상시 모집', unknown: '기간 확인 필요', closed: '마감' };

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// 휴대폰 캘린더에는 인터넷 주소만 넣는다 (data/raw/… 같은 저장소 안 경로는 휴대폰에서 못 연다).
const webLink = (benefit) => {
  const link = sourceLink(benefit);
  return /^https?:\/\//i.test(link ?? '') ? link : null;
};

export function mountCalendar(container, { benefits, storage = browserStorage(), now = () => new Date() }) {
  const favorites = createFavorites(storage);
  const today = () => todayKST(now());
  const [y, m] = today().split('-').map(Number);
  const state = { year: y, month: m, filter: favorites.list().length ? 'fav' : 'all' };

  const visible = () => (state.filter === 'fav' ? benefits.filter((b) => favorites.has(b.id)) : benefits);

  function render(focusId) {
    const day = today();
    const shown = visible();
    const groups = groupBenefits(shown, day);
    const favCount = benefits.filter((b) => favorites.has(b.id)).length;

    container.replaceChildren(...[
      el('h1', {}, '청년 혜택 캘린더'),
      el('p', { class: 'muted' }, '☆를 눌러 관심 혜택을 담으면 모집 기간과 마감일을 모아 볼 수 있어요. 담은 혜택은 이 기기에만 저장돼요.'),
      el('div', { class: 'cal-filter', role: 'group', 'aria-label': '보기' },
        filterButton('all', `전체 ${benefits.length}`),
        filterButton('fav', `관심 혜택 ${favCount}`)),
      state.filter === 'fav' && favCount === 0
        ? el('p', { class: 'cal-empty' }, '아직 담은 혜택이 없어요. "전체"에서 ☆를 눌러 담아 보세요.')
        : null,
      monthCard(shown, day),
      icsBox(day),
      list('모집 중·예정', groups.dated, '마감이 빠른 순이에요.'),
      list('상시 모집', groups.always, '정해진 마감일이 없어 캘린더에는 표시하지 않아요.'),
      list('모집 기간 확인 필요', groups.unknown, '공고에 날짜가 없어요. 원문에서 확인해 주세요.'),
      groups.closed.length
        ? el('details', { class: 'cal-closed' },
          el('summary', {}, `마감된 혜택 ${groups.closed.length}개`),
          groups.closed.map(item))
        : null,
    ].filter(Boolean));
    if (focusId) container.querySelector(`[data-star="${CSS.escape(focusId)}"]`)?.focus();
  }

  function filterButton(value, label) {
    const button = el('button', { type: 'button', 'aria-pressed': String(state.filter === value) }, label);
    button.addEventListener('click', () => {
      state.filter = value;
      render();
    });
    return button;
  }

  function monthCard(shown, day) {
    const events = toEvents(shown, day);
    const weeks = monthWeeks(state.year, state.month);
    const prefix = `${state.year}-${String(state.month).padStart(2, '0')}`;

    const move = (delta) => {
      const index = state.year * 12 + (state.month - 1) + delta;
      state.year = Math.floor(index / 12);
      state.month = (index % 12) + 1;
      render();
    };
    const navButton = (label, text, delta) => {
      const b = el('button', { type: 'button', class: 'cal-nav', 'aria-label': label }, text);
      b.addEventListener('click', () => move(delta));
      return b;
    };
    const todayButton = el('button', { type: 'button', class: 'cal-today' }, '오늘');
    todayButton.addEventListener('click', () => {
      [state.year, state.month] = day.split('-').map(Number);
      render();
    });

    return el('div', { class: 'cal-card' },
      el('div', { class: 'cal-head' },
        navButton('이전 달', '‹', -1),
        el('h2', { 'aria-live': 'polite' }, `${state.year}년 ${state.month}월`),
        navButton('다음 달', '›', 1),
        todayButton),
      el('div', { class: 'cal-weekdays', 'aria-hidden': 'true' }, WEEKDAYS.map((w) => el('span', {}, w))),
      weeks.map((week) => weekRow(week, events, day, prefix)),
      events.length === 0
        ? el('p', { class: 'cal-note' }, state.filter === 'fav'
          ? '담은 혜택 중 날짜가 정해진 모집이 없어요.'
          : '날짜가 정해진 모집이 없어요.')
        : null);
  }

  function weekRow(week, events, day, prefix) {
    const bars = layoutWeek(week, events);
    const hidden = bars.filter((b) => b.lane >= MAX_LANES).length;
    return el('div', { class: 'cal-week' },
      week.map((date, i) => el('span', {
        class: ['cal-day', date.startsWith(prefix) ? '' : 'other', date === day ? 'today' : ''].join(' ').trim(),
        style: `grid-column:${i + 1}`,
      }, String(Number(date.slice(8))))),
      bars.filter((b) => b.lane < MAX_LANES).map((bar) => {
        const { event } = bar;
        const showDday = bar.endsHere && event.hasEnd && event.dday;
        const button = el('button', {
          type: 'button',
          class: ['cal-bar', event.kind, bar.startsHere ? 'starts' : '', bar.endsHere ? 'ends' : ''].join(' ').trim(),
          style: `grid-column:${bar.col} / span ${bar.span};grid-row:${bar.lane + 2}`,
          title: `${event.title} (${event.start} ~ ${event.end})`,
        },
        el('span', { class: 'cal-bar-title' }, event.title),
        showDday ? el('span', { class: 'cal-bar-dday' }, event.dday.label) : null);
        button.addEventListener('click', () => openItem(event.id));
        return button;
      }),
      hidden ? el('span', { class: 'cal-more', style: `grid-row:${MAX_LANES + 2}` }, `+${hidden}개 더 (아래 목록)`) : null);
  }

  function icsBox(day) {
    const picked = benefits.filter((b) => favorites.has(b.id));
    const datedCount = groupBenefits(picked, day).dated.length;
    const button = el('button', { type: 'button', class: 'primary', disabled: datedCount === 0 },
      '관심 혜택을 휴대폰 캘린더에 넣기');
    button.addEventListener('click', () => {
      const { ics } = toIcs(picked, { today: day, now: now(), linkOf: webLink });
      const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
      const a = el('a', { href: url, download: 'youthpick-관심혜택.ics' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    return el('div', { class: 'cal-ics' },
      button,
      el('p', { class: 'muted' }, datedCount
        ? `.ics 파일로 받아 휴대폰 캘린더에 추가해요. 날짜가 정해진 관심 혜택 ${datedCount}개가 들어가고, 마감 전날 오전 9시에 알림이 와요.`
        : '날짜가 정해진 관심 혜택을 담으면 휴대폰 캘린더로 보낼 수 있어요.'));
  }

  function list(title, items, note) {
    if (!items.length) return null;
    return el('section', { class: 'cal-list' },
      el('h2', {}, `${title} `, el('small', {}, `${items.length}개`)),
      el('p', { class: 'muted' }, note),
      items.map(item));
  }

  function item({ benefit, kind, start, end, dday }) {
    const fav = favorites.has(benefit.id);
    const star = el('button', {
      type: 'button',
      class: 'cal-star',
      'data-star': benefit.id,
      'aria-pressed': String(fav),
      'aria-label': fav ? `${benefit.title} 관심 혜택에서 빼기` : `${benefit.title} 관심 혜택에 담기`,
    }, fav ? '★' : '☆');
    star.addEventListener('click', () => {
      favorites.toggle(benefit.id);
      render(benefit.id);
    });

    const range = start || end ? `${start ?? ''} ~ ${end ?? ''}` : null;
    const link = sourceLink(benefit);
    const docs = Array.isArray(benefit.documents) ? benefit.documents : [];
    return el('article', { class: 'cal-item', id: `cal-${benefit.id}` },
      star,
      el('div', { class: 'cal-item-body' },
        el('div', { class: 'badges' },
          dday ? el('span', { class: `badge ${dday.days <= 7 ? 'no' : 'ask'}` }, dday.label) : null,
          el('span', { class: `badge ${kind === 'closed' ? 'closed' : 'plain'}` }, KIND_LABEL[kind]),
          range ? el('span', { class: 'cal-range' }, range) : null),
        el('h3', {}, benefit.title),
        el('p', { class: 'muted' }, [benefit.agency, amountLabel(benefit)].filter(Boolean).join(' · ')),
        el('details', {},
          el('summary', {}, '필요 서류·신청'),
          benefit.summary ? el('p', { class: 'summary' }, benefit.summary) : null,
          docs.length
            ? el('ul', { class: 'cal-docs' }, docs.map((d) => el('li', {}, d)))
            : el('p', { class: 'muted' }, '필요 서류가 공고에 적혀 있지 않아요.'),
          link
            ? el('a', { href: link, target: '_blank', rel: 'noopener' }, '신청·원문 보기')
            : el('p', { class: 'muted' }, '신청 링크가 없어요.'))));
  }

  function openItem(id) {
    const target = container.querySelector(`#cal-${CSS.escape(id)}`);
    if (!target) return;
    target.querySelector('details').open = true;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('flash');
    setTimeout(() => target.classList.remove('flash'), 1200);
  }

  render();
  return { render };
}
