// 화면에서 쓰는 순수 함수 모음. DOM을 건드리지 않아서 node --test로 확인할 수 있다.

import { judgeBenefit } from '../eligibility.js';
import { compare, simulate } from '../simulate.js';

const MAN = 10_000;

// 소득은 정확한 금액 대신 구간으로 받는다 (제안서의 개인정보 최소 수집).
export const INCOME_BANDS = [
  { id: 'none', label: '소득 없음', min: 0, max: 0 },
  { id: 'b1', label: '1,200만원 이하', min: 1, max: 1200 * MAN },
  { id: 'b2', label: '1,200만 초과 ~ 2,400만원', min: 1200 * MAN + 1, max: 2400 * MAN },
  { id: 'b3', label: '2,400만 초과 ~ 3,600만원', min: 2400 * MAN + 1, max: 3600 * MAN },
  { id: 'b4', label: '3,600만 초과 ~ 4,800만원', min: 3600 * MAN + 1, max: 4800 * MAN },
  { id: 'b5', label: '4,800만 초과 ~ 6,000만원', min: 4800 * MAN + 1, max: 6000 * MAN },
  { id: 'b6', label: '6,000만 초과 ~ 7,500만원', min: 6000 * MAN + 1, max: 7500 * MAN },
  { id: 'b7', label: '7,500만원 초과', min: 7500 * MAN + 1, max: Infinity },
];

export const PERSONA_A = {
  goal: '1000', saving: '20', age: '21', region: '서울', status: 'student', income: 'b1', household: 'yes',
};

/** 폼의 문자열 값을 판별 코드가 쓰는 프로필로 바꾼다. 비어 있으면 null(❓). */
export function buildProfile({ age, region, status, income, household }) {
  const band = INCOME_BANDS.find((b) => b.id === income);
  return {
    age: age === '' || age == null ? null : Number(age),
    region: region || null,
    status: status || null,
    annualIncome: null,
    incomeRange: band ? { min: band.min, max: band.max } : null,
    independent: household === 'yes' ? true : household === 'no' ? false : null,
  };
}

/** 만원 단위 입력 문자열 → 원. 잘못된 값이면 null */
export function manToWon(text) {
  const t = String(text ?? '').replace(/,/g, '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * MAN) : null;
}

export function formatWon(won) {
  return `${(Math.round(won / 1000) / 10).toLocaleString('ko-KR')}만원`;
}

/** months개월 뒤의 연·월 */
export function arrivalLabel(months, today = new Date()) {
  const d = new Date(today.getFullYear(), today.getMonth() + months, 1);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}

const ORDER = { eligible: 0, check: 1, ineligible: 2 };

/** 혜택마다 판별 결과를 붙여서 받을 수 있는 것부터 정렬 */
export function judgeAll(benefits, profile) {
  return benefits
    .map((benefit) => ({ benefit, judge: judgeBenefit(benefit, profile) }))
    .sort((a, b) => ORDER[a.judge.overall] - ORDER[b.judge.overall]);
}

// A의 데이터 계약: includeInSimulation=false 는 받는 돈이 아니라서 계산에 넣지 않는다.
const EXCLUDE_TEXT = {
  loan: '대출·보증이라 받는 돈이 아니에요',
  wage: '일한 대가(급여)라 지원금으로 보지 않아요',
  organization: '기업·기관이 받는 지원금이에요',
  budget: '사업 전체 예산이라 개인 지원액이 아니에요',
  no_amount: '돈으로 환산할 지원 금액이 없어요',
};

export const countsInSimulation = (benefit) => benefit.includeInSimulation !== false;

/** 계산에서 빠진 이유. 계산에 들어가면 null */
export function skipReason({ benefit, judge }) {
  if (!countsInSimulation(benefit)) return EXCLUDE_TEXT[benefit.excludeReason] ?? '받는 돈으로 보기 어려워요';
  if (judge.overall === 'ineligible') return '조건이 맞지 않아요';
  return null;
}

/**
 * 기본으로 켜 두는 혜택: 조건이 모두 ✅ 인 것만. ❓ 가 있으면 받을 수 있는지 모르므로 꺼 둔다.
 * 사용자가 직접 바꾼 값(overrides: id → true/false)이 있으면 그것이 우선한다.
 */
export function selectedIds(judged, overrides = new Map()) {
  const on = new Set();
  for (const j of judged) {
    if (skipReason(j) !== null) continue;
    const value = overrides.has(j.benefit.id) ? overrides.get(j.benefit.id) : j.judge.overall === 'eligible';
    if (value) on.add(j.benefit.id);
  }
  return on;
}

/**
 * 계산에 넣을 수 있는 혜택: 미충족(❌)이 아니고 받는 돈인 것. 그중 on 에 든 것만 합산한다.
 * @param {{goal:number, monthlySaving:number, judged:Array, on:Set<string>}} input
 */
export function plan({ goal, monthlySaving, judged, on }) {
  const usable = judged.filter((j) => skipReason(j) === null).map((j) => j.benefit);
  const selected = usable.filter((b) => on.has(b.id));
  const { baseMonths, each, assumptions } = compare({ goal, monthlySaving, benefits: usable });
  const base = simulate({ goal, monthlySaving });
  const withBenefits = simulate({ goal, monthlySaving, benefits: selected });
  const savedMonths =
    baseMonths != null && withBenefits.months != null ? baseMonths - withBenefits.months : null;

  // 조건 확인이 안 된(❓) 혜택을 빼고 ✅ 혜택만 썼을 때. ❓가 섞여 있으면 결과가 부풀 수 있어서 따로 보여준다.
  const overall = new Map(judged.map((j) => [j.benefit.id, j.judge.overall]));
  const uncertain = selected.filter((b) => overall.get(b.id) === 'check');
  const certainRun = simulate({ goal, monthlySaving, benefits: selected.filter((b) => overall.get(b.id) === 'eligible') });
  const certain = {
    uncertainCount: uncertain.length,
    months: certainRun.months,
    savedMonths: baseMonths != null && certainRun.months != null ? baseMonths - certainRun.months : null,
  };

  // 확인이 필요한 혜택까지 전부 받는다고 가정한 경우 (꺼 둔 ❓ 혜택을 켜면 얼마나 달라지는지)
  const allRun = simulate({ goal, monthlySaving, benefits: usable });
  const all = {
    uncertainTotal: usable.filter((b) => overall.get(b.id) === 'check').length,
    months: allRun.months,
    savedMonths: baseMonths != null && allRun.months != null ? baseMonths - allRun.months : null,
  };
  return { usable, selected, each, assumptions, base, withBenefits, savedMonths, certain, all };
}

export function amountLabel({ benefitType, amount: a }) {
  const parts = [];
  if (benefitType === 'contribution') {
    if (a.matchRate != null) parts.push(`납입액의 ${Math.round(a.matchRate * 1000) / 10}% 기여금`);
    if (a.matchCapMonthly != null) parts.push(`월 최대 ${formatWon(a.matchCapMonthly)}`);
  } else {
    if (a.monthly) parts.push(`월 ${formatWon(a.monthly)} ${benefitType === 'cash' ? '지급' : '지출 감소'}`);
    if (benefitType === 'cash' && a.lumpSum) parts.push(`일시금 ${formatWon(a.lumpSum)}`);
  }
  if (a.durationMonths != null) parts.push(`${a.durationMonths}개월`);
  return parts.join(' · ') || '금액 정보 확인 필요';
}

/** 모집 상태. 날짜 문자열(YYYY-MM-DD)끼리 비교한다. */
export function periodStatus(period, today = new Date()) {
  if (!period) return { closed: false, label: '모집 기간 확인 필요' };
  if (period.always) return { closed: false, label: '상시 모집' };
  const { start, end } = period;
  if (!start && !end) return { closed: false, label: '모집 기간 확인 필요' };
  const pad = (n) => String(n).padStart(2, '0');
  const now = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const range = `${start ?? ''} ~ ${end ?? ''}`.trim();
  if (end && end < now) return { closed: true, label: `모집 마감 (${range})` };
  if (start && start > now) return { closed: false, label: `모집 예정 (${range})` };
  return { closed: false, label: `모집 중 (${range})` };
}

/** 공고 원문으로 가는 링크. http(s) 신청 링크가 우선이고, 없으면 저장소의 원문 파일. */
export function sourceLink({ applyUrl, sourceFile }) {
  if (/^https?:\/\//i.test(applyUrl ?? '')) return applyUrl;
  if (/^data\/raw\/[\w-]+(\.[\w-]+)*$/.test(sourceFile ?? '')) return sourceFile;
  return null;
}
