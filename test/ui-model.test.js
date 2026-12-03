import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { judgeCondition, MET, UNMET, UNKNOWN } from '../src/eligibility.js';
import {
  PERSONA_A, buildProfile, judgeAll, manToWon, periodStatus, plan, skipReason, sourceLink,
} from '../src/ui/model.js';

const load = (file) => JSON.parse(readFileSync(file, 'utf8')).benefits;

function planFor(input, off = new Set()) {
  const judged = judgeAll(load('data/benefits.sample.json'), buildProfile(input));
  return plan({ goal: manToWon(input.goal), monthlySaving: manToWon(input.saving), judged, off });
}

test('화면의 페르소나 A는 demo와 같은 숫자: 50개월 → 36개월', () => {
  const r = planFor(PERSONA_A);
  assert.equal(r.base.months, 50);
  assert.equal(r.withBenefits.months, 36);
  assert.equal(r.savedMonths, 14);
});

test('혜택을 모두 끄면 기본 도달 시점과 같다', () => {
  const r = planFor(PERSONA_A, new Set(['sample-rent', 'sample-savings']));
  assert.equal(r.withBenefits.months, r.base.months);
});

test('소득 구간: 전부 기준 안이면 ✅, 밖이면 ❌, 걸치면 ❓', () => {
  const cond = { field: 'income', op: 'range', min: null, max: 30_000_000 };
  const status = (income) => judgeCondition(cond, buildProfile({ income })).status;
  assert.equal(status('b2'), MET);
  assert.equal(status('b3'), UNKNOWN);
  assert.equal(status('b4'), UNMET);
  assert.equal(status(''), UNKNOWN);
});

test('빈 입력은 null, 만원 입력은 원 단위', () => {
  assert.equal(buildProfile({ age: '', region: '', household: '' }).age, null);
  assert.equal(manToWon('1,000'), 10_000_000);
  assert.equal(manToWon('abc'), null);
  assert.equal(manToWon(''), null);
});

test('모집 마감 여부', () => {
  const period = { start: '2026-10-07', end: '2026-10-16', always: false };
  assert.equal(periodStatus(period, new Date(2026, 9, 16)).closed, false);
  assert.equal(periodStatus(period, new Date(2026, 9, 17)).closed, true);
});

test('원문 링크는 http(s) 또는 data/raw 파일만', () => {
  assert.equal(sourceLink({ applyUrl: 'javascript:alert(1)' }), null);
  assert.equal(sourceLink({ sourceFile: 'data/raw/../../.env' }), null);
  assert.equal(sourceLink({ sourceFile: 'data/raw/sample-rent.txt' }), 'data/raw/sample-rent.txt');
});

test('includeInSimulation=false(대출·급여 등)는 계산과 목록에서 빠지고 이유가 붙는다', () => {
  const [rent] = load('data/benefits.sample.json').filter((b) => b.id === 'sample-rent');
  const loan = { ...structuredClone(rent), id: 'loan', title: '대출', includeInSimulation: false, excludeReason: 'loan' };
  const judged = judgeAll([rent, loan], buildProfile(PERSONA_A));
  const r = plan({ goal: 10_000_000, monthlySaving: 200_000, judged, off: new Set() });
  assert.deepEqual(r.usable.map((b) => b.id), ['sample-rent']);
  assert.equal(r.withBenefits.months, 38);
  assert.match(skipReason(judged.find((j) => j.benefit.id === 'loan')), /대출/);
  assert.equal(skipReason(judged.find((j) => j.benefit.id === 'sample-rent')), null);
});

test('❓ 혜택이 섞이면 ✅ 혜택만 쓴 결과를 따로 계산한다', () => {
  const r = planFor(PERSONA_A); // 기준 데이터: 월세 지원은 ✅, 적금은 ❓(근로소득 확인 필요)
  assert.equal(r.certain.uncertainCount, 1);
  assert.equal(r.certain.months, 38); // 월세 지원만: 50 → 38
  assert.equal(r.certain.savedMonths, 12);
  assert.equal(r.withBenefits.months, 36); // 전부 쓰면 기준 숫자(50 → 36)는 그대로
});
