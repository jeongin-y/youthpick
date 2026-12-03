import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareConditions, evaluate } from '../src/evaluate.js';

const { benefits: gold } = JSON.parse(readFileSync('data/labels.json', 'utf8'));

test('정답과 똑같으면 100%', () => {
  const { summary } = evaluate(gold, structuredClone(gold));
  assert.equal(summary.recall, 1);
  assert.equal(summary.precision, 1);
  assert.equal(summary.verdictAgreement, 1);
});

test('조건 누락을 잡고, 판별이 달라진 프로필을 보여준다', () => {
  const pred = structuredClone(gold);
  const savings = pred.find((b) => b.id === 'sample-savings');
  savings.conditions = savings.conditions.filter((c) => c.field !== 'other'); // "소득 있음" 누락
  const { rows, summary } = evaluate(gold, pred);
  const row = rows.find((r) => r.id === 'sample-savings');
  assert.equal(row.conditions.missing[0].label, '근로·사업소득 있음');
  assert.ok(row.verdicts.some((v) => v.gold === 'check' && v.pred === 'eligible'));
  assert.ok(summary.recall < 1);
});

test('표기만 다른 조건은 같은 것으로 본다 (서울특별시=서울, 소득 하한 0=null)', () => {
  const g = [
    { field: 'region', op: 'in', values: ['서울'] },
    { field: 'income', op: 'range', min: null, max: 36000000 },
  ];
  const p = [
    { field: 'income', op: 'range', min: 0, max: 36000000 },
    { field: 'region', op: 'in', values: ['서울특별시'] },
  ];
  assert.equal(compareConditions(g, p).matched, 2);
});

test('"지역: 전국"은 조건으로 세지 않는다', () => {
  const age = { field: 'age', op: 'range', min: 19, max: 34, values: null, label: '만 19~34세', evidence: '' };
  const nationwide = { field: 'region', op: 'in', min: null, max: null, values: ['전국'], label: '전국', evidence: '' };
  const r = compareConditions([age], [age, nationwide]);
  assert.equal(r.pred, 1);
  assert.equal(r.extra.length, 0);
});

test('정답에 금액·기간이 없으면 비교하지 않는다', () => {
  const gold = { id: 'x', title: 'x', conditions: [] };
  const pred = { id: 'x', title: 'x', conditions: [], benefitType: 'cash', amount: { monthly: 1 }, period: { always: true } };
  assert.equal(evaluate([gold], [pred]).summary.fieldMismatches, 0);
});

test('추출 안 된 라벨은 따로 센다', () => {
  const { summary } = evaluate(gold, []);
  assert.equal(summary.extracted, 0);
  assert.equal(summary.recall, null);
});
