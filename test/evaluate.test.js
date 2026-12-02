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

test('추출 안 된 라벨은 따로 센다', () => {
  const { summary } = evaluate(gold, []);
  assert.equal(summary.extracted, 0);
  assert.equal(summary.recall, null);
});
