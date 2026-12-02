// 온통청년 청년정책 API 응답 → 공고 텍스트(data/raw/*.txt)
//
// 필드 이름은 2026-12 실제 응답(`npm run collect -- --inspect`)으로 확인했다.
// zipCd는 우편번호가 아니라 법정동 코드 목록이다 (앞 두 자리 = 시·도, 11 = 서울).

export const ENDPOINT = 'https://www.youthcenter.go.kr/go/ythip/getPlcy';

// 각 항목: 공고 텍스트에 쓸 라벨 → 후보 필드 이름들 (앞에서부터 처음 값이 있는 것)
export const FIELDS = {
  id: ['plcyNo'],
  title: ['plcyNm'],
  agency: ['sprvsnInstCdNm', 'operInstCdNm', 'rgtrInstCdNm'],
  category: ['lclsfNm', 'mclsfNm'],
  description: ['plcyExplnCn'],
  support: ['plcySprtCn'],
  minAge: ['sprtTrgtMinAge'],
  maxAge: ['sprtTrgtMaxAge'],
  // earnCndSeCd(0043001 무관 / 0043002 금액 / 0043003 기타)는 코드라 AI가 오해할 수 있어 넣지 않는다
  incomeCondition: ['earnEtcCn'],
  incomeMin: ['earnMinAmt'],
  incomeMax: ['earnMaxAmt'],
  extraQualification: ['addAplyQlfcCndCn'],
  restriction: ['ptcpPrpTrgtCn'],
  applyPeriod: ['aplyYmd'],
  applyMethod: ['plcyAplyMthdCn'],
  documents: ['sbmsnDcmntCn'],
  applyUrl: ['aplyUrlAddr', 'refUrlAddr1'],
  zipCodes: ['zipCd'],
};

export function pick(item, key) {
  for (const name of FIELDS[key]) {
    const v = item?.[name];
    if (v != null && String(v).trim() !== '' && String(v).trim() !== '0') return String(v).trim();
  }
  return null;
}

// 응답에서 정책 목록과 전체 건수를 꺼낸다. 구조가 다르면 null.
export function readPage(json) {
  const r = json?.result ?? json;
  const list = r?.youthPolicyList ?? r?.youthPolicy ?? null;
  const total = Number(r?.pagging?.totCount ?? r?.paging?.totCount ?? NaN);
  return Array.isArray(list) ? { list, total: Number.isFinite(total) ? total : null } : null;
}

// 법정동 코드 앞 두 자리 11 = 서울. 전국 정책도 서울 코드를 포함하므로 같이 걸린다.
const SEOUL_PREFIX = '11';

export function regionScope(item) {
  const raw = pick(item, 'zipCodes');
  if (!raw) return 'unknown';
  const prefixes = new Set(raw.split(/[,\s]+/).filter(Boolean).map((c) => c.slice(0, 2)));
  if (prefixes.size >= 15) return 'national'; // 시·도 17곳 중 대부분이면 전국으로 본다
  return prefixes.has(SEOUL_PREFIX) ? 'seoul' : 'other';
}

// 신청기간 구분 코드 (aplyPrdSeCd). 2026-12 실제 응답 3,997건에서 확인.
const APPLY_PERIOD_CODES = { '0057001': 'period', '0057002': 'always', '0057003': 'closed' };

// 오늘(YYYYMMDD) 기준 신청 상태: 'open'(기간 안) | 'always'(상시) | 'closed'(마감·기간 지남) | 'unknown'
export function applyStatus(item, today) {
  const kind = APPLY_PERIOD_CODES[item?.aplyPrdSeCd];
  if (kind === 'always' || kind === 'closed') return kind;
  const ends = [...String(item?.aplyYmd ?? '').matchAll(/~\s*(\d{8})/g)].map((m) => m[1]);
  if (ends.length === 0) return 'unknown';
  return ends.some((end) => end >= today) ? 'open' : 'closed';
}

// 지원 내용·설명에 금액("20만원", "500천원", "1.5억원")이 적혀 있는지.
// 목표 도달 계산에 쓸 수 있는 혜택을 먼저 고르기 위한 간단한 신호다 (정확한 금액은 AI가 추출).
const MONEY = /\d[\d,.]*\s*[천백억]?\s*만?\s*원/;
export const hasMoneyAmount = (item) => MONEY.test(`${item?.plcySprtCn ?? ''} ${item?.plcyExplnCn ?? ''}`);

// 수집 우선순위 (작을수록 먼저). 위원 모집·센터 운영 같은 '참여·기반' 정책은 금액이 없어 뺀다(null).
//   0 서울+금액  1 전국+금액  2 서울  3 전국
export function collectRank(item) {
  const categories = String(item?.lclsfNm ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (categories.length > 0 && categories.every((c) => c.startsWith('참여'))) return null;
  return (hasMoneyAmount(item) ? 0 : 2) + (regionScope(item) === 'seoul' ? 0 : 1);
}

// 한국 시간 기준 오늘 날짜 YYYYMMDD (GitHub Actions는 UTC라서 따로 맞춘다)
export const todayKst = (now = new Date()) =>
  new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10).replaceAll('-', '');

// 소득 금액(earnMinAmt/earnMaxAmt)은 대부분 만원 단위다 ("연소득 5천만 원 이하" → 5000).
// 가끔 원 단위(10000000)로 들어온 것도 있어서, 10만 이상이면 원으로 보고 만원으로 바꾼다.
const manwon = (v) => {
  const n = Number(v);
  if (!n) return null;
  const m = n >= 100000 ? Math.round(n / 10000) : n;
  return `${m.toLocaleString('ko-KR')}만원`;
};

// AI 구조화(extract.js)에 넘길 공고 텍스트. 같은 정책이면 항상 같은 텍스트가 나와야
// 해시 비교로 "안 바뀐 공고는 다시 호출하지 않기"가 동작한다.
export function toNoticeText(item) {
  const scope = regionScope(item);
  const age = [pick(item, 'minAge'), pick(item, 'maxAge')];
  // 소득 구분이 '금액'(0043002)일 때만 금액을 쓴다. '기타'인데 금액 칸에 지원금이 들어간 사례가 있다.
  const incomeByAmount = item?.earnCndSeCd === '0043002';
  const income = incomeByAmount ? [manwon(pick(item, 'incomeMin')), manwon(pick(item, 'incomeMax'))] : [];

  const lines = [
    `정책명: ${pick(item, 'title') ?? ''}`,
    ['주관기관', pick(item, 'agency')],
    ['분류', pick(item, 'category')],
    ['대상 지역', scope === 'national' ? '전국' : scope === 'seoul' ? '서울' : null],
    ['정책 설명', pick(item, 'description')],
    ['지원 내용', pick(item, 'support')],
    ['지원 대상 연령', age[0] || age[1] ? `만 ${age[0] ?? ''}세 ~ 만 ${age[1] ?? ''}세` : null],
    ['소득 조건', pick(item, 'incomeCondition')],
    ['소득 범위', income[0] || income[1] ? `${income[0] ?? ''} ~ ${income[1] ?? ''}` : null],
    ['추가 자격 조건', pick(item, 'extraQualification')],
    ['참여 제한 대상', pick(item, 'restriction')],
    ['신청 기간', item?.aplyPrdSeCd === '0057002' ? '상시 모집' : pick(item, 'applyPeriod')],
    ['신청 방법', pick(item, 'applyMethod')],
    ['제출 서류', pick(item, 'documents')],
    ['신청 URL', pick(item, 'applyUrl')],
  ];

  return (
    lines
      .filter((l) => typeof l === 'string' || l[1])
      .map((l) => (typeof l === 'string' ? l : `\n${l[0]}\n${l[1]}`))
      .join('\n') + '\n'
  );
}

export const fileIdFor = (item) => `yc-${pick(item, 'id')}`;
