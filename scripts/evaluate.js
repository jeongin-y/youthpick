// 정답 라벨과 AI 추출 결과를 비교해 정확도를 출력한다.
//   npm run evaluate
//   npm run evaluate -- --gold data/labels.json --pred data/benefits.json

import { readFile } from 'node:fs/promises';
import { evaluate, TEST_PROFILES } from '../src/evaluate.js';

const argv = process.argv.slice(2);
const opt = (name, def) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : def);
const GOLD = opt('--gold', 'data/labels.json');
const PRED = opt('--pred', 'data/benefits.json');

const load = async (f) => JSON.parse(await readFile(f, 'utf8')).benefits;
const pct = (x) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
const desc = (c) => `${c.label} [${c.field}]`;

const { rows, summary } = evaluate(await load(GOLD), await load(PRED));

for (const r of rows) {
  console.log(`\n■ ${r.title} (${r.id})`);
  if (r.notExtracted) {
    console.log('   아직 추출 안 됨');
    continue;
  }
  const c = r.conditions;
  console.log(`   조건 ${c.matched}/${c.gold} 일치 (AI 조건 ${c.pred}개)`);
  for (const m of c.missing) console.log(`   ✘ 누락: ${desc(m)}`);
  for (const e of c.extra) console.log(`   ＋ 정답에 없음: ${desc(e)}`);
  for (const d of r.fields) console.log(`   ≠ ${d}`);
  for (const v of r.verdicts.filter((v) => !v.same)) {
    console.log(`   ⚠ 판별 다름 · ${v.profile}: 정답 ${v.gold}, AI ${v.pred}`);
  }
}

console.log('\n── 요약 ──');
console.log(`정답 라벨 ${summary.labeled}건 중 추출된 것 ${summary.extracted}건`);
console.log(`조건 재현율 ${pct(summary.recall)}  (낮으면 조건 누락 → 못 받는 혜택 추천 위험)`);
console.log(`조건 정밀도 ${pct(summary.precision)}  (낮으면 없는 조건 추가 → 받을 수 있는 혜택 놓침)`);
console.log(`판별 일치율 ${pct(summary.verdictAgreement)}  (테스트 프로필 ${TEST_PROFILES.length}명 기준, 최종 지표)`);
console.log(`금액·기간 불일치 ${summary.fieldMismatches}건`);
