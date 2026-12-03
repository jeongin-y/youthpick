// 페르소나 A(자취하는 대학생)로 판별 + 시뮬레이션을 돌려본다.
//   npm run demo                기준 데이터(data/benefits.sample.json)로 실행. 결과가 항상 같아야 한다 (50개월 → 36개월)
//   npm run demo -- --real      실제 수집 데이터(data/benefits.json)로 실행
//
// 실제 데이터는 매일 바뀌므로, 화면 숫자 확인(C의 완료 기준)은 기준 데이터로 한다.

import { readFile } from 'node:fs/promises';
import { judgeBenefit, STATUS_ICON } from '../src/eligibility.js';
import { compare } from '../src/simulate.js';

const REAL = process.argv.includes('--real');
const DATA_FILE = REAL ? 'data/benefits.json' : 'data/benefits.sample.json';

const profile = { age: 21, region: '서울', status: 'student', annualIncome: 7_800_000, independent: true };
const goal = 10_000_000;
const monthlySaving = 200_000;
const won = (n) => `${(n / 10_000).toLocaleString()}만원`;

const { benefits } = JSON.parse(await readFile(DATA_FILE, 'utf8'));
console.log(`데이터: ${DATA_FILE} (혜택 ${benefits.length}개)\n`);

console.log(`페르소나 A: 만 ${profile.age}세, ${profile.region}, 대학생, 자취, 연소득 ${won(profile.annualIncome)}`);
console.log(`목표 ${won(goal)}, 월 ${won(monthlySaving)} 저축\n`);

const judged = benefits.map((b) => judgeBenefit(b, profile));
for (const j of judged) {
  console.log(`■ ${j.title}  → ${j.overall}`);
  for (const r of j.results) console.log(`   ${STATUS_ICON[r.status]} ${r.label}${r.reason ? `  (${r.reason})` : ''}`);
  if (j.nearMiss) console.log(`   💡 "${j.nearMiss.label}" 조건만 맞추면 받을 수 있어요`);
}

// 시뮬레이션에 넣는 혜택: ❌가 없고(✅ 또는 ❓), 받는 돈으로 볼 수 있는 것
// (대출·급여·기관 지원금·사업 예산은 includeInSimulation=false)
const excluded = benefits.filter((b) => b.includeInSimulation === false);
const usable = benefits.filter(
  (b) => b.includeInSimulation !== false && judged.find((j) => j.id === b.id).overall !== 'ineligible',
);
const result = compare({ goal, monthlySaving, benefits: usable });

if (excluded.length) {
  console.log(`\n시뮬레이션에서 뺀 혜택 ${excluded.length}개:`);
  for (const b of excluded) console.log(`  - ${b.title} (${b.excludeReason})`);
}
console.log(`\n혜택 없이: ${result.baseMonths}개월`);
for (const e of result.each) console.log(`  + ${e.title}: ${e.months}개월 (${e.savedMonths}개월 단축)`);
console.log(`모두 쓰면: ${result.combined.months}개월 (${result.combined.savedMonths}개월 단축)`);
console.log('\n계산 가정:');
for (const a of result.assumptions) console.log(`  · ${a}`);
