// AI 추출 결과(benefits.json)를 사람이 만든 정답(labels.json)과 비교한다.
//
// 두 가지를 본다.
//  1) 조건 단위: 정답 조건을 AI가 찾았는가(재현율), AI 조건이 정답에 있는가(정밀도)
//     - 재현율이 낮으면 "조건 누락" → 못 받는 혜택을 추천하게 됨 (가장 위험)
//  2) 판별 단위: 여러 테스트 프로필에서 정답과 AI 결과의 판별(eligible/check/ineligible)이 같은가
//     - 사용자가 실제로 보게 되는 결과라 최종 지표로 쓴다

import { judgeBenefit } from './eligibility.js';
import { normalizeRegion } from './normalize.js';

const squash = (s) => (s ?? '').replace(/\s+/g, '');

function signature(c) {
  switch (c.field) {
    case 'age':
    case 'income': {
      // 하한 0과 null은 같은 뜻으로 본다
      const min = c.min ? c.min : '';
      const max = c.max ?? '';
      return `${c.field}:${c.op}:${min}-${max}`;
    }
    case 'region':
    case 'status':
    case 'household': {
      const values = (c.values ?? []).map((v) => (c.field === 'region' ? normalizeRegion(v) : v)).sort();
      return `${c.field}:${c.op}:${values.join('|')}`;
    }
    default:
      return null; // other: 근거 문장으로 비교
  }
}

function sameCondition(a, b) {
  const sa = signature(a);
  const sb = signature(b);
  if (sa || sb) return sa === sb;
  // 둘 다 other: 근거 문장이 겹치면 같은 조건으로 본다
  const ea = squash(a.evidence);
  const eb = squash(b.evidence);
  return ea.length > 0 && eb.length > 0 && (ea.includes(eb) || eb.includes(ea));
}

// "지역: 전국"은 아무도 제외하지 않으므로 조건으로 세지 않는다
const isNationwide = (c) => c.field === 'region' && c.op === 'in' && (c.values ?? []).map(normalizeRegion).every((v) => v === '전국');

export function compareConditions(goldAll, predAll) {
  const gold = goldAll.filter((c) => !isNationwide(c));
  const pred = predAll.filter((c) => !isNationwide(c));
  const used = new Set();
  const missing = [];
  let matched = 0;
  for (const g of gold) {
    const i = pred.findIndex((p, idx) => !used.has(idx) && sameCondition(g, p));
    if (i >= 0) {
      used.add(i);
      matched++;
    } else {
      missing.push(g);
    }
  }
  const extra = pred.filter((_, idx) => !used.has(idx));
  return { matched, gold: gold.length, pred: pred.length, missing, extra };
}

const AMOUNT_KEYS = ['monthly', 'lumpSum', 'durationMonths', 'matchRate', 'matchCapMonthly', 'depositCapMonthly'];

export function compareFields(gold, pred) {
  const diffs = [];
  // 정답에 적힌 항목만 비교한다 (조건만 라벨링한 정답도 있다)
  if ('benefitType' in gold && gold.benefitType !== pred.benefitType) {
    diffs.push(`benefitType ${gold.benefitType} ≠ ${pred.benefitType}`);
  }
  if ('includeInSimulation' in gold && gold.includeInSimulation !== pred.includeInSimulation) {
    diffs.push(`includeInSimulation ${gold.includeInSimulation} ≠ ${pred.includeInSimulation}`);
  }
  if (gold.amount) {
    for (const k of AMOUNT_KEYS) {
      if ((gold.amount[k] ?? null) !== (pred.amount?.[k] ?? null)) {
        diffs.push(`amount.${k} ${gold.amount[k] ?? null} ≠ ${pred.amount?.[k] ?? null}`);
      }
    }
  }
  if (gold.period) {
    for (const k of ['start', 'end', 'always']) {
      if ((gold.period[k] ?? null) !== (pred.period?.[k] ?? null)) {
        diffs.push(`period.${k} ${gold.period[k] ?? null} ≠ ${pred.period?.[k] ?? null}`);
      }
    }
  }
  return diffs;
}

// 판별 비교에 쓰는 테스트 프로필: 제안서 페르소나 A·B·C + 경계 사례
export const TEST_PROFILES = [
  { name: 'A 자취 대학생', age: 21, region: '서울', status: 'student', annualIncome: 7_800_000, independent: true },
  { name: 'B 취준생', age: 25, region: '서울', status: 'jobseeker', annualIncome: 0, independent: false },
  { name: 'C 사회초년생', age: 27, region: '서울', status: 'employed', annualIncome: 32_000_000, independent: true },
  { name: '고소득 재직자', age: 30, region: '서울', status: 'employed', annualIncome: 70_000_000, independent: true },
  { name: '만 35세', age: 35, region: '서울', status: 'jobseeker', annualIncome: 0, independent: true },
  { name: '부산 거주', age: 24, region: '부산', status: 'jobseeker', annualIncome: 0, independent: true },
];

export function compareVerdicts(gold, pred, profiles = TEST_PROFILES) {
  return profiles.map((p) => {
    const g = judgeBenefit(gold, p).overall;
    const a = judgeBenefit(pred, p).overall;
    return { profile: p.name, gold: g, pred: a, same: g === a };
  });
}

export function evaluate(goldList, predList) {
  const predById = new Map(predList.map((b) => [b.id, b]));
  const rows = [];
  for (const gold of goldList) {
    const pred = predById.get(gold.id);
    if (!pred) {
      rows.push({ id: gold.id, title: gold.title, notExtracted: true });
      continue;
    }
    rows.push({
      id: gold.id,
      title: gold.title,
      conditions: compareConditions(gold.conditions, pred.conditions),
      fields: compareFields(gold, pred),
      verdicts: compareVerdicts(gold, pred),
    });
  }

  const done = rows.filter((r) => !r.notExtracted);
  const sum = (f) => done.reduce((n, r) => n + f(r), 0);
  const matched = sum((r) => r.conditions.matched);
  const goldN = sum((r) => r.conditions.gold);
  const predN = sum((r) => r.conditions.pred);
  const verdictN = sum((r) => r.verdicts.length);
  const verdictSame = sum((r) => r.verdicts.filter((v) => v.same).length);

  return {
    rows,
    summary: {
      labeled: goldList.length,
      extracted: done.length,
      recall: goldN ? matched / goldN : null,
      precision: predN ? matched / predN : null,
      verdictAgreement: verdictN ? verdictSame / verdictN : null,
      fieldMismatches: sum((r) => r.fields.length),
    },
  };
}
