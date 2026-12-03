import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FAVORITES_KEY, classify, createFavorites, dday, groupBenefits, layoutWeek, monthWeeks,
  parseDate, toEvents, toIcs, todayKST,
} from '../src/calendar/core.js';

const sample = JSON.parse(readFileSync('data/benefits.sample.json', 'utf8')).benefits;
const make = (id, period, extra = {}) => ({ id, title: `혜택 ${id}`, agency: '기관', period, ...extra });

test('한국 시간 기준 오늘: UTC 12/2 16시는 한국 12/3', () => {
  assert.equal(todayKST(new Date('2026-12-02T16:00:00Z')), '2026-12-03');
  assert.equal(todayKST(new Date('2026-12-02T14:59:59Z')), '2026-12-02');
});

test('없는 날짜·형식이 틀린 값은 날짜로 보지 않는다', () => {
  assert.equal(parseDate('2026-12-31'), '2026-12-31');
  assert.equal(parseDate('2026-02-30'), null);
  assert.equal(parseDate('2026/12/31'), null);
  assert.equal(parseDate(null), null);
});

test('D-Day: 마감 당일 D-Day, 하루 전 D-1, 지나면 null', () => {
  assert.deepEqual(dday('2026-12-20', '2026-12-20'), { days: 0, label: 'D-Day' });
  assert.deepEqual(dday('2026-12-20', '2026-12-19'), { days: 1, label: 'D-1' });
  assert.equal(dday('2026-12-20', '2026-12-21'), null);
  assert.deepEqual(dday('2027-01-02', '2026-12-30'), { days: 3, label: 'D-3' }, '해를 넘겨도 계산');
});

test('모집 상태: 중·예정·마감·상시·날짜 없음', () => {
  const today = '2026-12-03';
  assert.equal(classify(make('a', { start: '2026-12-01', end: '2026-12-20', always: false }), today).kind, 'open');
  assert.equal(classify(make('b', { start: '2026-12-10', end: '2026-12-20', always: false }), today).kind, 'upcoming');
  assert.equal(classify(make('c', { start: '2026-10-07', end: '2026-10-16', always: false }), today).kind, 'closed');
  assert.equal(classify(make('d', { start: null, end: null, always: true }), today).kind, 'always');
  assert.equal(classify(make('e', { start: null, end: null, always: false }), today).kind, 'unknown');
  assert.equal(classify(make('f', null), today).kind, 'unknown', 'period가 없어도 깨지지 않음');
});

test('날짜가 한쪽만 있어도 처리한다', () => {
  const today = '2026-12-03';
  const endOnly = classify(make('a', { start: null, end: '2026-12-10', always: false }), today);
  assert.equal(endOnly.kind, 'open');
  assert.equal(endOnly.dday.label, 'D-7');
  const startOnly = classify(make('b', { start: '2026-12-15', end: null, always: false }), today);
  assert.equal(startOnly.kind, 'upcoming');
  assert.equal(startOnly.dday, null);
  const events = toEvents([make('a', { start: null, end: '2026-12-10', always: false })], today);
  assert.deepEqual([events[0].start, events[0].end, events[0].hasStart], ['2026-12-10', '2026-12-10', false]);
});

test('샘플 데이터: 월세는 캘린더, 구직수당은 상시, 적금은 마감 (12/3 기준)', () => {
  const g = groupBenefits(sample, '2026-12-03');
  assert.deepEqual(g.dated.map((x) => x.benefit.id), ['sample-rent']);
  assert.deepEqual(g.always.map((x) => x.benefit.id), ['sample-jobseeker']);
  assert.deepEqual(g.closed.map((x) => x.benefit.id), ['sample-savings']);
  assert.equal(g.dated[0].dday.label, 'D-17');
});

test('캘린더 목록은 마감이 빠른 순', () => {
  const g = groupBenefits([
    make('late', { start: '2026-12-01', end: '2026-12-31', always: false }),
    make('noend', { start: '2026-12-05', end: null, always: false }),
    make('soon', { start: '2026-11-01', end: '2026-12-05', always: false }),
  ], '2026-12-03');
  assert.deepEqual(g.dated.map((x) => x.benefit.id), ['soon', 'late', 'noend']);
});

test('달력: 2026년 12월은 11/29(일)부터 5주', () => {
  const weeks = monthWeeks(2026, 12);
  assert.equal(weeks.length, 5);
  assert.equal(weeks[0][0], '2026-11-29');
  assert.equal(weeks[0][2], '2026-12-01');
  assert.equal(weeks.at(-1).at(-1), '2027-01-02');
  assert.equal(monthWeeks(2026, 2).length, 4, '2026년 2월은 일요일 시작 28일이라 딱 4주');
});

test('막대 배치: 주를 넘는 기간은 잘라서, 겹치면 다음 줄로', () => {
  const week = monthWeeks(2026, 12)[2]; // 12/13(일) ~ 12/19(토)
  const events = [
    { id: 'rent', start: '2026-12-01', end: '2026-12-20' },
    { id: 'short', start: '2026-12-15', end: '2026-12-16' },
    { id: 'after', start: '2026-12-17', end: '2026-12-17' },
    { id: 'outside', start: '2026-12-21', end: '2026-12-25' },
  ];
  const bars = layoutWeek(week, events);
  const by = Object.fromEntries(bars.map((b) => [b.event.id, b]));
  assert.equal(bars.length, 3);
  assert.deepEqual([by.rent.col, by.rent.span, by.rent.startsHere, by.rent.endsHere, by.rent.lane], [1, 7, false, false, 0]);
  assert.deepEqual([by.short.col, by.short.span, by.short.lane], [3, 2, 1]);
  assert.equal(by.after.lane, 1, '앞 막대가 끝난 칸부터는 같은 줄을 다시 쓴다');
});

test('.ics: 날짜 있는 혜택만, 모집 기간 + 마감일(전날 알림)', () => {
  const { ics, included } = toIcs(sample, { today: '2026-12-03', now: new Date('2026-12-03T00:00:00Z') });
  assert.deepEqual(included, ['sample-rent']);
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.match(ics, /DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261221/, '종일 일정의 끝은 다음 날');
  assert.match(ics, /DTSTART;VALUE=DATE:20261220\r\nDTEND;VALUE=DATE:20261221/);
  assert.match(ics, /TRIGGER:-PT15H/);
  assert.ok(ics.includes('[마감] [가상] 청년 월세 지원'), '한글 제목이 그대로 들어감');
  assert.ok(!ics.includes('구직활동'), '상시 모집은 빠짐');
  assert.ok(!ics.includes('자산형성'), '마감된 혜택은 빠짐');
});

test('.ics: 쉼표·세미콜론·줄바꿈은 이스케이프, 한 줄은 75바이트 이하', () => {
  const long = make('x', { start: '2026-12-01', end: '2026-12-31', always: false }, {
    title: '쉼표, 세미콜론; 역슬래시\\ 들어간 아주 긴 한글 제목 '.repeat(3),
    summary: '첫 줄\n둘째 줄',
    applyUrl: 'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch?plcyNo=20261021005400214207',
  });
  const { ics } = toIcs([long], { today: '2026-12-03', linkOf: (b) => b.applyUrl });
  const lines = ics.split('\r\n');
  for (const line of lines) assert.ok(new TextEncoder().encode(line).length <= 75, `너무 긴 줄: ${line}`);
  const unfolded = ics.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('쉼표\\, 세미콜론\\; 역슬래시\\\\'));
  assert.ok(unfolded.includes('첫 줄\\n둘째 줄'));
  assert.ok(unfolded.includes('URL:https://www.youthcenter.go.kr/'));
  assert.ok(!/�/.test(new TextDecoder().decode(new TextEncoder().encode(unfolded))), '글자가 깨지지 않음');
});

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); } };
}

test('관심 혜택: 담기·빼기가 저장소에 남아 새로고침 뒤에도 유지', () => {
  const storage = fakeStorage();
  const fav = createFavorites(storage);
  assert.equal(fav.toggle('sample-rent'), true);
  assert.equal(fav.toggle('sample-savings'), true);
  assert.equal(fav.toggle('sample-rent'), false);
  const reloaded = createFavorites(storage);
  assert.deepEqual(reloaded.list(), ['sample-savings']);
  assert.ok(reloaded.has('sample-savings'));
  assert.equal(storage.data[FAVORITES_KEY], '["sample-savings"]');
});

test('관심 혜택: 저장 내용이 깨졌거나 저장이 막혀도 동작', () => {
  assert.deepEqual(createFavorites(fakeStorage({ [FAVORITES_KEY]: '{깨진' })).list(), []);
  assert.deepEqual(createFavorites(fakeStorage({ [FAVORITES_KEY]: '[1,"a",null]' })).list(), ['a']);
  const blocked = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
  const fav = createFavorites(blocked);
  assert.equal(fav.toggle('x'), true, '메모리에는 남는다');
  assert.ok(createFavorites(null).toggle('y'));
});
